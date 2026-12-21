// Starts what the Playwright web runs need on one machine, the way earlier phases ran it:
// faucet, sponsor, health, a crank backup, the bot signer, two house bots, the
// progress service and (with `web`) the web app built with test hooks. HOUSE_TABLE picks the
// house table (default 30). Each process gets
// only its own keys, by reference. Logs and pids go to a state folder outside the
// repository (relayer-ptm in the game keys folder).
//
//   tsx stack.ts                  start everything that is not running (web included)
//   tsx stack.ts bot-1 bot-2      start only these (STACK_START for spectate.ts)
//   tsx stack.ts stop             stop what this launcher started
//
// Test limits: LIMIT_PER_WALLET 6, TABLE_LIMIT_PER_WALLET 2 and LIMIT_PER_IP 20 (every script and
// both bots share 127.0.0.1), so every script can run back to back.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import { DIR, load, loadFile, ROOT } from "../devnet/lib.ts";

// MOMENTS_OPERATOR_REF (a path to the operator key, never the key) may come from the root .env.
if (fs.existsSync(`${ROOT}.env`))
  for (const line of fs.readFileSync(`${ROOT}.env`, "utf8").split("\n")) {
    const m = /^(MOMENTS_[A-Z_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
const STATE = process.env.STACK_DIR ?? `${DIR}/relayer-ptm`;
fs.mkdirSync(STATE, { recursive: true, mode: 0o700 });
const PIDS = `${STATE}/pids.json`;
const pids: Record<string, number> = fs.existsSync(PIDS) ? JSON.parse(fs.readFileSync(PIDS, "utf8")) : {};
const alive = (pid?: number) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const base = { PATH: process.env.PATH!, HOME: process.env.HOME!, SOLANA_RPC: "https://api.devnet.solana.com", PER_RPC: "https://devnet-tee.magicblock.app", RELAYER_STATE_DIR: STATE };
const socket = `${DIR}/bot-signer.sock`;
const botWallet = (n: number) => loadFile(`${DIR}/bots/bot-${n}/wallet.json`).publicKey.toBase58();
const RELAYER = `${ROOT}services/relayer`;
/** The house table the bots, services and web app use (the Cash Out migration made a new one). */
const HOUSE = process.env.HOUSE_TABLE ?? "30";

const procs: Record<string, { cwd: string; args: string[]; env: Record<string, string> }> = {
  faucet: { cwd: RELAYER, args: ["--import", "tsx", "src/faucet.ts"], env: { FAUCET_SIGNER_REF: `file:${DIR}/faucet.json`, FAUCET_PAYER_REF: `file:${DIR}/faucet-payer.json` } },
  sponsor: { cwd: RELAYER, args: ["--import", "tsx", "src/sponsor.ts"], env: { SPONSOR_SIGNER_REF: `file:${DIR}/sponsor.json`, LIMIT_PER_WALLET: "6", TABLE_LIMIT_PER_WALLET: "2", LIMIT_PER_IP: "20" } },
  health: { cwd: RELAYER, args: ["--import", "tsx", "src/health.ts"], env: { HEALTH_BALANCES: `faucet=${load("faucet-payer").publicKey.toBase58()},sponsor=${load("sponsor").publicKey.toBase58()}` } },
  crank: { cwd: RELAYER, args: ["--import", "tsx", "src/crank.ts"], env: { INSTANCE: "crank-ptm" } },
  "bot-signer": { cwd: RELAYER, args: ["--import", "tsx", "src/bot-signer.ts"], env: { BOT_OPERATOR_REF: `file:${DIR}/bot-operator.json`, BOT_SIGNER_SOCKET: socket, BOT_WALLETS: [1, 2].map(botWallet).join(",") } },
  "bot-1": { cwd: RELAYER, args: ["--import", "tsx", "src/bot.ts"], env: { BOT_DIR: `${DIR}/bots/bot-1`, BOT_TABLE: HOUSE, BOT_SEAT: "2", BOT_SIGNER_SOCKET: socket } },
  "bot-2": { cwd: RELAYER, args: ["--import", "tsx", "src/bot.ts"], env: { BOT_DIR: `${DIR}/bots/bot-2`, BOT_TABLE: HOUSE, BOT_SEAT: "3", BOT_SIGNER_SOCKET: socket } },
  progress: { cwd: `${ROOT}services/progress`, args: ["--import", "tsx", "src/progress.ts"], env: { PROGRESS_TABLES: HOUSE } },
  moments: { cwd: `${ROOT}services/moments`, args: ["--import", "tsx", "src/moments.ts"], env: { MOMENTS_TABLES: HOUSE, MOMENTS_OPERATOR_REF: process.env.MOMENTS_OPERATOR_REF ?? "" } },
};

function start(name: string) {
  if (alive(pids[name])) return console.log(JSON.stringify({ already: name, pid: pids[name] }));
  if (name === "web") return startWeb();
  const p = procs[name];
  if (!p) throw new Error(`unknown process ${name}`);
  if (name === "moments" && !fs.existsSync(`${p.cwd}/src/moments.ts`)) return;
  if (name === "moments" && !p.env.MOMENTS_OPERATOR_REF) return console.log(JSON.stringify({ skipped: "moments", reason: "MOMENTS_OPERATOR_REF not set" }));
  const out = fs.openSync(`${STATE}/${name}.log`, "a", 0o600);
  const c = spawn(process.execPath, p.args, { cwd: p.cwd, env: { ...base, ...p.env }, stdio: ["ignore", out, out], detached: true });
  c.unref();
  pids[name] = c.pid!;
  console.log(JSON.stringify({ started: name, pid: c.pid }));
}

function startWeb() {
  const web = `${ROOT}apps/web`, env = { ...process.env, PORT: process.env.WEB_PORT ?? "3000", NEXT_PUBLIC_TEST_HOOKS: "1", NEXT_PUBLIC_HOUSE_TABLES: HOUSE, NEXT_PUBLIC_PROGRESS_URL: "http://127.0.0.1:8790", NEXT_PUBLIC_MOMENTS_URL: "http://127.0.0.1:8791", NEXT_PUBLIC_MOMENTS_AUTHORITY: momentsAuthority() };
  const build = fs.openSync(`${STATE}/web-build.log`, "w", 0o600);
  execFileSync("pnpm", ["build"], { cwd: web, env, stdio: ["ignore", build, build] });
  const out = fs.openSync(`${STATE}/web.log`, "a", 0o600);
  const c = spawn("pnpm", ["start"], { cwd: web, env, stdio: ["ignore", out, out], detached: true });
  c.unref();
  pids.web = c.pid!;
  console.log(JSON.stringify({ started: "web", pid: c.pid }));
}

const args = process.argv.slice(2);
if (args[0] === "stop") {
  for (const [name, pid] of Object.entries(pids)) {
    if (!alive(pid)) continue;
    try {
      process.kill(name === "web" ? -pid : pid, "SIGTERM"); // the web app runs in its own process group
    } catch {
      try {
        process.kill(pid, "SIGTERM");
      } catch {}
    }
    console.log(JSON.stringify({ stopped: name, pid }));
  }
  fs.writeFileSync(PIDS, "{}", { mode: 0o600 });
} else {
  for (const n of args.length ? args : [...Object.keys(procs), "web"]) start(n);
  fs.writeFileSync(PIDS, JSON.stringify(pids), { mode: 0o600 });
  // spectate.ts reads "name pid" lines (STACK_PIDS).
  fs.writeFileSync(`${STATE}/pids.txt`, Object.entries(pids).map(([k, v]) => `${k} ${v}`).join("\n") + "\n", { mode: 0o600 });
}
process.exit(0);

/** The operator's public address, for the web's Collection to tell real cards from look-alikes. */
function momentsAuthority(): string {
  const ref = process.env.MOMENTS_OPERATOR_REF ?? "";
  if (!ref.startsWith("file:/")) return "";
  return loadFile(ref.slice(5)).publicKey.toBase58();
}
