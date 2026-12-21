// Starts the relayer's processes the way an operator would, each with only the settings
// it needs, and stops only what it started. Their logs go to files outside the repository.
import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import { BASE_URL, DIR, load, loadFile, ROOT, sleep, state, TEE_URL } from "./lib.ts";

export type LogLine = { process: string; event: string; at: number } & Record<string, any>;
const SERVICE = `${ROOT}services/relayer`;
export const PORTS = { faucet: "28787", sponsor: "28788", health: "28789" };
export const FAUCET = `http://127.0.0.1:${PORTS.faucet}`, SPONSOR = `http://127.0.0.1:${PORTS.sponsor}`, HEALTH = `http://127.0.0.1:${PORTS.health}/health`;
export const botNames = (n: number) => Array.from({ length: n }, (_, i) => `bot-${i + 1}`);
export const botWallet = (name: string) => loadFile(`${DIR}/bots/${name}/wallet.json`).publicKey;

export class Stack {
  readonly lines: LogLine[] = [];
  readonly children = new Map<string, ChildProcess>();
  readonly dir: string;
  private readonly out: fs.WriteStream;
  constructor(readonly run: string, private readonly more: Record<string, string> = {}) {
    this.dir = `${DIR}/relayer-${run}`;
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.out = fs.createWriteStream(`${this.dir}/run.log`, { flags: "w", mode: 0o600 });
    process.on("exit", () => this.children.forEach((c) => c.kill("SIGKILL")));
  }
  private start(name: string, script: string, env: Record<string, string>): ChildProcess {
    // Not our own environment: a process gets its own keys and nothing else.
    const c = spawn(process.execPath, ["--import", "tsx", `src/${script}.ts`], {
      cwd: SERVICE, stdio: ["ignore", "pipe", "pipe", "ipc"],
      env: { PATH: process.env.PATH!, HOME: process.env.HOME!, SOLANA_RPC: BASE_URL, PER_RPC: TEE_URL, RELAYER_STATE_DIR: this.dir, ...env, ...this.more },
    });
    let rest = "";
    c.stdout!.on("data", (d) => {
      const parts = (rest + d).split("\n");
      rest = parts.pop()!;
      for (const p of parts) {
        this.out.write(p + "\n");
        try {
          this.lines.push({ ...JSON.parse(p), at: Date.now() });
        } catch {}
      }
    });
    c.stderr!.on("data", (d) => this.out.write(`[${name} stderr] ${d}`));
    c.on("exit", () => this.children.get(name) === c && this.children.delete(name));
    this.children.set(name, c);
    return c;
  }
  faucet = (name = "faucet", env = {}) => this.start(name, "faucet", { FAUCET_PORT: PORTS.faucet, FAUCET_SIGNER_REF: `file:${DIR}/faucet.json`, FAUCET_PAYER_REF: `file:${DIR}/faucet-payer.json`, ...env });
  sponsor = (name = "sponsor", env = {}) => this.start(name, "sponsor", { SPONSOR_PORT: PORTS.sponsor, SPONSOR_SIGNER_REF: `file:${DIR}/sponsor.json`, ...env });
  health = () => this.start("health", "health", { HEALTH_PORT: PORTS.health, HEALTH_BALANCES: `faucet=${load("faucet-payer").publicKey.toBase58()},sponsor=${load("sponsor").publicKey.toBase58()}` });
  crank = (name: string) => this.start(name, "crank", { INSTANCE: name });
  signer = (bots: string[]) => this.start("bot-signer", "bot-signer", { BOT_OPERATOR_REF: `file:${DIR}/bot-operator.json`, BOT_SIGNER_SOCKET: this.socket, BOT_WALLETS: bots.map((b) => botWallet(b).toBase58()).join(",") });
  get socket() {
    return `${DIR}/bot-signer.sock`;
  }
  bot = (name: string, seat: number, env: Record<string, string> = {}) =>
    this.start(name, "bot", { BOT_DIR: `${DIR}/bots/${name}`, BOT_TABLE: state.table!, BOT_SEAT: String(seat), BOT_SIGNER_SOCKET: this.socket, FAUCET_URL: FAUCET, SPONSOR_URL: SPONSOR, BOT_DEPOSIT_USDC: "200", BOT_MAX_PER_TABLE: "4", BOT_ONLY_WITH_HUMANS: "0", ...env });

  seen = (process_: string, event: string, since = 0) => this.lines.find((l) => l.process === process_ && l.event === event && l.at >= since);
  async wait(process_: string, event: string, ms: number, since = 0): Promise<LogLine> {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
      const l = this.seen(process_, event, since);
      if (l) return l;
      if (!this.children.has(process_)) break;
    }
    throw new Error(`${process_} did not report "${event}"; see run.log in its state folder`);
  }
  /** kill -9 */
  async kill(name: string) {
    const c = this.children.get(name)!;
    c.kill("SIGKILL");
    await new Promise((r) => c.once("exit", r));
  }
  async stop(name: string, ms = 15_000) {
    const c = this.children.get(name);
    if (!c) return;
    const done = new Promise((r) => c.once("exit", r));
    c.kill("SIGTERM");
    await Promise.race([done, sleep(ms)]);
    if (this.children.has(name)) c.kill("SIGKILL");
  }
  async stopAll() {
    const bots = [...this.children.keys()].filter((n) => /^bot-\d/.test(n));
    await Promise.all(bots.map((b) => this.stop(b, 150_000))); // they finish the hand and leave
    await Promise.all([...this.children.keys()].map((n) => this.stop(n)));
  }
  private audits = 0;
  /** What a bot reads in its own ledger. */
  async audit(name: string): Promise<bigint> {
    const c = this.children.get(name), id = ++this.audits;
    if (!c) throw new Error(`${name} is not running`);
    const answer = new Promise<string | null>((ok, no) => {
      const on = (m: any) => {
        if (m?.audit !== id) return;
        c.off("message", on);
        ok(m.available);
      };
      c.on("message", on);
      setTimeout(() => no(new Error(`${name} did not answer the audit`)), 15_000);
    });
    c.send({ audit: id });
    const v = await answer;
    if (v === null) throw new Error(`${name} could not read its ledger`);
    return BigInt(v);
  }
}
export function readCounts(stack: Stack, instance: string) {
  const all = JSON.parse(fs.readFileSync(`${stack.dir}/${instance}-counts.json`, "utf8"));
  return all[state.table!] ?? null;
}
