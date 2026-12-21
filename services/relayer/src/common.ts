// Settings, keys, logs and state files. Settings come from the environment; secrets only
// as references to files outside the repository.
import { Keypair, PublicKey } from "@solana/web3.js";
import { type Base, type Config, configKey, decode, programDataKey } from "@bluffex/protocol";
import fs from "node:fs";
import path from "node:path";

export const env = (name: string, fallback?: string): string => {
  const v = process.env[name] || fallback;
  if (v === undefined) throw new Error(`${name} is not set`);
  return v;
};
export const envNumber = (name: string, fallback: number): number => {
  const n = Number(process.env[name] || fallback);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} is not a number`);
  return n;
};
export const urls = () => ({ base: env("SOLANA_RPC", "https://api.devnet.solana.com"), per: env("PER_RPC", "https://devnet-tee.magicblock.app") });

export function readKey(file: string): Keypair {
  if (fs.statSync(file).mode & 0o077) throw new Error(`others may read ${file}; run chmod 600`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}
/** `NAME=file:/absolute/path.json`. A key itself is never accepted in the environment. */
export function keyFromRef(name: string): Keypair {
  const ref = env(name);
  if (!ref.startsWith("file:/")) throw new Error(`${name} must be file:/absolute/path`);
  return readKey(ref.slice(5));
}

/** The public config. Refuses to run with the admin's or the program's upgrade key: a
 *  relayer process must never hold either. */
export async function startUp(base: Base, keys: Keypair[]): Promise<Config> {
  const [config, program] = await Promise.all([base.account(configKey), base.account(programDataKey)]);
  if (!config || !program) throw new Error("the game is not set up on this cluster");
  const c = decode("Config", config.data);
  const forbidden = [c.admin, new PublicKey(program.data.slice(13, 45))]; // ProgramData: tag, slot, Some, authority
  if (keys.some((k) => forbidden.some((f) => f.equals(k.publicKey)))) throw new Error("this process must not hold the admin or upgrade key");
  return c;
}

/** One JSON object per line. Callers pass public facts only. */
export const logger = (process_: string) => (event: string, facts: Record<string, unknown> = {}) => console.log(JSON.stringify({ process: process_, event, ...facts }));
/** An error's name, and its text only when it is one of ours: others may contain a URL with a token. */
export function reason(e: unknown): string {
  const x = e as Error;
  return ["RpcError", "NotSeenError"].includes(x?.name) || x?.constructor?.name === "GameError" ? `${x.name}: ${x.message}`.slice(0, 200) : String(x?.name ?? "error");
}

export function stateDir(): string {
  const dir = env("RELAYER_STATE_DIR");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
/** Complete or not at all, also if the process is killed while writing. */
export function writeFile(file: string, text: string) {
  const tmp = `${file}.${process.pid}.tmp`, fd = fs.openSync(tmp, "w", 0o600);
  fs.writeSync(fd, text);
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  fs.renameSync(tmp, file);
}
export function readJson<T>(file: string, empty: T): T {
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as T) : empty;
}

/** Only one process at a time, on this machine. A lock left by a killed process is taken over. */
export function lock(name: string): void {
  const file = path.join(stateDir(), `${name}.lock`);
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: "wx", mode: 0o600 });
      process.on("exit", () => fs.rmSync(file, { force: true }));
      return;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      if (isRunning(Number(fs.readFileSync(file, "utf8")))) break;
      fs.rmSync(file, { force: true });
    }
  }
  throw new Error(`another ${name} is already running`);
}
function isRunning(pid: number): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}
/** Runs `last` once on Ctrl-C or `kill`, then ends. */
export function onStop(last: () => unknown = () => {}) {
  let stopping = false;
  for (const s of ["SIGINT", "SIGTERM"] as const)
    process.on(s, async () => {
      if (stopping) return;
      stopping = true;
      await last();
      process.exit(0);
    });
}
