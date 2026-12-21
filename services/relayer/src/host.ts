// Runs every service and bot on one always-on host, behind one proxy (README, "Hosting").
//   HOUSE_TABLES=30,31  two bots per table, bot-1 and bot-2 at the first, and so on
//   DATA_DIR            the persistent volume: limits, counts, and each bot's folder
//   KEYS_DIR            mode-600 key files, on a disk that does not outlive the host
//   PROXY_HOST          address the proxy listens on (default all; 127.0.0.1 behind a tunnel)
// Keys come from the platform's secret store, either as files already in KEYS_DIR, or as
// SECRET_<NAME> variables holding the key file's text, which are written there at the start
// and then removed from this process's settings. Each child gets only its own references.
import fs from "node:fs";
import path from "node:path";
import type { Keypair } from "@solana/web3.js";
import { Base } from "@bluffex/protocol";
import { env, envNumber, logger, readKey, startUp, urls } from "./common.ts";
import { PORTS, proxy } from "./proxy.ts";
import { Supervisor, type Proc } from "./supervise.ts";

export const KEYS = ["faucet", "faucet-payer", "sponsor", "bot-operator", "moments-operator"] as const;
const SERVICES = new URL("../../", import.meta.url).pathname;
const secretName = (file: string) => `SECRET_${file.toUpperCase().replaceAll("-", "_")}`;

/** Puts one secret from the settings into a private file, unless the file is there already. */
function place(e: NodeJS.ProcessEnv, name: string, file: string, keepOld: boolean) {
  const v = e[name];
  delete e[name];
  if (v && !(keepOld && fs.existsSync(file))) {
    JSON.parse(v); // a cut-off secret stops the host here, not a service later
    fs.writeFileSync(file, v, { mode: 0o600 });
  }
  if (!fs.existsSync(file)) throw new Error(`no key: neither ${path.basename(file)} nor ${name} is there`);
  fs.chmodSync(file, 0o600);
}

export interface Plan { procs: Proc[]; keys: Keypair[]; stateDir: string }
/** Prepares the folders and says which processes run with which settings. */
export function plan(e: NodeJS.ProcessEnv): Plan {
  const need = (n: string) => {
    if (!e[n]) throw new Error(`${n} is not set`);
    return e[n]!;
  };
  const data = need("DATA_DIR"), keysDir = need("KEYS_DIR"), run = path.join(keysDir, "run"), state = path.join(data, "state");
  for (const d of [keysDir, run, data, state, path.join(data, "bots")]) fs.mkdirSync(d, { recursive: true, mode: 0o700 }), fs.chmodSync(d, 0o700);
  // A lock names a process id. After a restart of the host the same number may belong to
  // another process, and the faucet would refuse to start for good. The volume belongs to this
  // host alone and nothing runs yet, so every lock here is an old one.
  for (const f of fs.readdirSync(state)) if (f.endsWith(".lock")) fs.rmSync(path.join(state, f));

  const tables = need("HOUSE_TABLES").split(",").map((x) => x.trim()).filter(Boolean), origin = need("ALLOWED_ORIGIN");
  if (!/^https?:\/\/[^/*\s]+$/.test(origin)) throw new Error("ALLOWED_ORIGIN must be exactly one origin, with no path and no *");
  for (const k of KEYS) place(e, secretName(k), path.join(keysDir, `${k}.json`), false);
  const bots = tables.flatMap((table, t) => [0, 1].map((i) => ({ name: `bot-${2 * t + i + 1}`, table, seat: 2 + i })));
  for (const b of bots) {
    const dir = path.join(data, "bots", b.name);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const k of ["wallet", "seal"]) place(e, `${secretName(b.name)}_${k.toUpperCase()}`, path.join(dir, `${k}.json`), true);
  }
  const wallets = bots.map((b) => readKey(path.join(data, "bots", b.name, "wallet.json")));
  const ref = (k: string) => `file:${path.join(keysDir, `${k}.json`)}`;
  const optional = (names: string[]) => Object.fromEntries(names.flatMap((n) => (e[n] ? [[n, e[n]!]] : [])));
  const base: Record<string, string> = { PATH: e.PATH ?? "", HOME: e.HOME ?? "/tmp", NODE_ENV: "production", RELAYER_STATE_DIR: state, ...optional(["SOLANA_RPC", "PER_RPC"]) };
  const web = { ALLOWED_ORIGIN: origin, TRUSTED_PROXY_HOPS: need("TRUSTED_PROXY_HOPS"), LISTEN_HOST: "127.0.0.1", TRUST_SAME_HOST: "1" };
  const socket = path.join(run, "bot-signer.sock");
  const proc = (name: string, folder: string, file: string, own: Record<string, string>): Proc => ({ name, cwd: path.join(SERVICES, folder), args: ["--import", "tsx", `src/${file}.ts`], env: { ...base, ...own } });
  const address = (k: string) => readKey(path.join(keysDir, `${k}.json`)).publicKey.toBase58();
  return {
    stateDir: state,
    keys: [...KEYS.map((k) => readKey(path.join(keysDir, `${k}.json`))), ...wallets],
    procs: [
      proc("faucet", "relayer", "faucet", { ...web, FAUCET_PORT: String(PORTS.faucet), FAUCET_SIGNER_REF: ref("faucet"), FAUCET_PAYER_REF: ref("faucet-payer"), ...optional(["FAUCET_HOURLY_CAP", "LIMIT_PER_IP", "SOL_FLOOR"]) }),
      proc("sponsor", "relayer", "sponsor", { ...web, SPONSOR_PORT: String(PORTS.sponsor), SPONSOR_SIGNER_REF: ref("sponsor"), ...optional(["SPONSOR_HOURLY_CAP", "LIMIT_PER_IP", "LIMIT_PER_WALLET", "SOL_FLOOR", "TABLE_LIMIT_PER_WALLET", "TABLE_LIMIT_PER_IP", "TABLE_HOURLY_CAP", "TABLE_RESERVE_SOL"]) }),
      proc("health", "relayer", "health", { ...web, HEALTH_PORT: String(PORTS.health), HEALTH_BALANCES: `faucet=${address("faucet-payer")},sponsor=${address("sponsor")}`, ...optional(["HEALTH_LOW_PLAYERS"]) }),
      proc("crank", "relayer", "crank", { INSTANCE: "crank-host" }),
      proc("bot-signer", "relayer", "bot-signer", { BOT_OPERATOR_REF: ref("bot-operator"), BOT_SIGNER_SOCKET: socket, BOT_WALLETS: wallets.map((w) => w.publicKey.toBase58()).join(",") }),
      proc("progress", "progress", "progress", { ...web, PROGRESS_PORT: String(PORTS.progress) }),
      proc("moments", "moments", "moments", { ...web, MOMENTS_PORT: String(PORTS.moments), MOMENTS_OPERATOR_REF: ref("moments-operator"), MOMENTS_URI_BASE: `${origin}/moments` }),
      ...bots.map((b) => proc(b.name, "relayer", "bot", { BOT_DIR: path.join(data, "bots", b.name), BOT_NAME: b.name, BOT_TABLE: b.table, BOT_SEAT: String(b.seat), BOT_SIGNER_SOCKET: socket })),
    ],
  };
}

/** Gives the folders to the user the services run as, when this process starts as root. */
function giveTo(uid: number, dir: string) {
  fs.chownSync(dir, uid, uid);
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) f.isDirectory() ? giveTo(uid, path.join(dir, f.name)) : fs.lchownSync(path.join(dir, f.name), uid, uid);
}

async function main() {
  const log = logger("host"), p = plan(process.env);
  await startUp(new Base(urls().base), p.keys); // refuses to run with the admin or upgrade key
  const uid = process.getuid?.() === 0 ? envNumber("RUN_AS_UID", 1000) : undefined;
  if (uid !== undefined) for (const d of [env("KEYS_DIR"), env("DATA_DIR")]) giveTo(uid, d);
  const all = new Supervisor({ log, uid });
  for (const x of p.procs) all.start(x);
  const server = proxy(envNumber("PORT", 8080), () => ({ status: "ok", processes: all.status() }), log, { host: process.env.PROXY_HOST, logHops: process.env.LOG_HOPS === "1" });
  let stopping = false;
  for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, async () => {
    if (stopping) return;
    stopping = true;
    log("stopping");
    server.close();
    await all.stop(envNumber("STOP_GRACE_MS", 100_000)); // a bot plays its hand to the end first
    process.exit(0);
  });
}
if (process.argv[1] && import.meta.url === new URL(`file://${fs.realpathSync(process.argv[1])}`).href) await main();
