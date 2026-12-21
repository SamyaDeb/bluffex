import { Keypair } from "@solana/web3.js";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { KEYS, plan } from "../src/host.ts";
import { clientIp, Limits, LOCAL } from "../src/limits.ts";
import { proxy, route } from "../src/proxy.ts";
import { Supervisor } from "../src/supervise.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "host-"));
afterAll(() => fs.rmSync(root, { recursive: true }));
const listening = (s: http.Server) => new Promise<number>((ok) => (s.listening ? ok((s.address() as any).port) : s.once("listening", () => ok((s.address() as any).port))));
const secret = () => JSON.stringify([...Keypair.generate().secretKey]);
let n = 0;
function settings(tables = "30,31,32") {
  const dir = path.join(root, String(n++)), e: NodeJS.ProcessEnv = { PATH: "p", DATA_DIR: `${dir}/data`, KEYS_DIR: `${dir}/keys`, HOUSE_TABLES: tables, ALLOWED_ORIGIN: "https://play.example.com", TRUSTED_PROXY_HOPS: "2" };
  for (const k of KEYS) e[`SECRET_${k.toUpperCase().replaceAll("-", "_")}`] = secret();
  tables.split(",").forEach((_, t) => [1, 2].forEach((i) => ["WALLET", "SEAL"].forEach((k) => (e[`SECRET_BOT_${2 * t + i}_${k}`] = secret()))));
  return e;
}

describe("the plan", () => {
  it("two bots per table, keys only as private files, each process only its own", () => {
    const e = settings(), all = Object.entries(e).filter(([k]) => k.startsWith("SECRET_")).map(([, v]) => v!), { procs, keys } = plan(e);
    expect(procs.map((p) => p.name)).toEqual(["faucet", "sponsor", "health", "crank", "bot-signer", "progress", "moments", "bot-1", "bot-2", "bot-3", "bot-4", "bot-5", "bot-6"]);
    expect(procs.filter((p) => p.name.startsWith("bot-") && p.name !== "bot-signer").map((p) => [p.env.BOT_TABLE, p.env.BOT_SEAT])).toEqual([["30", "2"], ["30", "3"], ["31", "2"], ["31", "3"], ["32", "2"], ["32", "3"]]);
    expect(Object.keys(e).some((k) => k.startsWith("SECRET_"))).toBe(false); // gone from our own settings
    const text = JSON.stringify(procs);
    for (const s of all) expect(text).not.toContain(s);
    const refs = procs.flatMap((p) => Object.entries(p.env).filter(([k]) => k.endsWith("_REF")).map(([k, v]) => `${p.name} ${k} ${path.basename(v)}`));
    expect(refs).toEqual(["faucet FAUCET_SIGNER_REF faucet.json", "faucet FAUCET_PAYER_REF faucet-payer.json", "sponsor SPONSOR_SIGNER_REF sponsor.json", "bot-signer BOT_OPERATOR_REF bot-operator.json", "moments MOMENTS_OPERATOR_REF moments-operator.json"]);
    for (const f of fs.readdirSync(e.KEYS_DIR!).filter((f) => f.endsWith(".json"))) expect(fs.statSync(path.join(e.KEYS_DIR!, f)).mode & 0o777).toBe(0o600);
    expect(procs.find((p) => p.name === "moments")!.env.MOMENTS_URI_BASE).toBe("https://play.example.com/moments");
    expect(keys).toHaveLength(KEYS.length + 6);
  });
  it("a restart keeps the bots' own keys and clears old locks", () => {
    const e = settings("30"), again = { ...e }, wallet = path.join(e.DATA_DIR!, "bots/bot-1/wallet.json"), lock = path.join(e.DATA_DIR!, "state/faucet.lock");
    plan(e);
    const first = fs.readFileSync(wallet, "utf8");
    fs.writeFileSync(lock, String(process.pid)); // a live process id, as a new container may reuse it
    again.SECRET_BOT_1_WALLET = secret();
    plan(again);
    expect(fs.readFileSync(wallet, "utf8")).toBe(first);
    expect(fs.existsSync(lock)).toBe(false);
  });
  it("refuses a missing key, a broken key and a loose origin, without showing a key", () => {
    const a = settings("30");
    delete a.SECRET_SPONSOR;
    expect(() => plan(a)).toThrow("SECRET_SPONSOR");
    for (const o of ["*", "https://play.example.com/", "play.example.com"]) expect(() => plan({ ...settings("30"), ALLOWED_ORIGIN: o })).toThrow("ALLOWED_ORIGIN");
    expect(() => plan({ ...settings("30"), SECRET_SPONSOR: "[1,2" })).toThrow();
  });
});

describe("the proxy", () => {
  it("knows its services and nothing else", () => {
    expect(route("/faucet/faucet")).toEqual({ service: "faucet", path: "/faucet" });
    expect(route("/health")).toEqual({ service: "health", path: "/health" });
    expect(route("/progress/leaderboard?x=1")).toEqual({ service: "progress", path: "/leaderboard?x=1" });
    for (const bad of ["/", "/faucet", "/bot-signer/x", "/constructor/x", "/health/x", "/faucet/../sponsor/x"]) expect(route(bad)).toBeNull();
  });
  it("adds the address it saw, so a forged header changes nothing", async () => {
    const service = http.createServer((q, r) => r.end(clientIp(q.socket.remoteAddress, String(q.headers["x-forwarded-for"]), 1))), port = await listening(service.listen(0, "127.0.0.1"));
    const s = proxy(0, () => ({ status: "ok" }), () => {}, { host: "127.0.0.1", ports: { faucet: port } }), url = `http://127.0.0.1:${await listening(s)}`;
    for (const forged of [undefined, "6.6.6.6", "6.6.6.6, 7.7.7.7"]) expect(await (await fetch(`${url}/faucet/x`, { headers: forged ? { "x-forwarded-for": forged } : {} })).text()).toBe("127.0.0.1");
    expect(await (await fetch(`${url}/up`)).json()).toEqual({ status: "ok" });
    service.closeAllConnections();
    service.close();
    await new Promise((r) => setTimeout(r, 20));
    expect((await fetch(`${url}/faucet/x`)).status).toBe(502); // down: a plain answer, no hang
    s.close();
  });
});

describe("our own bots", () => {
  it("share one address without using up its limit, and nobody outside can look like one", () => {
    expect(clientIp("127.0.0.1", undefined, 2, true)).toBe(LOCAL);
    expect(clientIp("127.0.0.1", undefined, 2)).toBe("127.0.0.1");
    expect(clientIp("127.0.0.1", "9.9.9.9, 10.0.0.1", 2, true)).toBe("9.9.9.9"); // through the proxy
    expect(clientIp("127.0.0.1", "", 2, true)).not.toBe(LOCAL);
    expect(clientIp("9.9.9.9", undefined, 2, true)).toBe("9.9.9.9");
    const l = new Limits(root, "own", () => 5), rules = { perWallet: 1, perIp: 1, total: 4 };
    for (const w of ["a", "b", "c"]) expect(l.take("session", w, LOCAL, rules).ok).toBe(true);
    expect(l.take("session", "a", LOCAL, rules)).toMatchObject({ limit: "wallet" });
    expect(l.take("session", "d", "1.1.1.1", rules).ok).toBe(true);
    expect(l.take("session", "e", LOCAL, rules)).toMatchObject({ limit: "total" });
  });
});

describe("the supervisor", () => {
  it("restarts what ends, passes only the listed settings, and stops everything", async () => {
    const out = path.join(root, "runs"), log: string[] = [];
    process.env.HOST_TEST_LEAK = "1";
    const s = new Supervisor({ log: (e) => log.push(e), firstWaitMs: 20 });
    s.start({ name: "a", cwd: root, args: ["-e", `require("fs").appendFileSync(${JSON.stringify(out)}, (process.env.HOST_TEST_LEAK ?? "clean") + process.env.MINE + "\\n"); setInterval(() => {}, 1000)`], env: { MINE: "!" } });
    const lines = () => (fs.existsSync(out) ? fs.readFileSync(out, "utf8").trim().split("\n") : []);
    await expect.poll(() => lines().length, { timeout: 5_000 }).toBe(1);
    process.kill(s.pid("a")!, "SIGKILL");
    await expect.poll(() => lines().length, { timeout: 5_000 }).toBe(2);
    expect(lines()).toEqual(["clean!", "clean!"]);
    expect(s.status()).toEqual({ a: { running: true, restarts: 1 } });
    const pid = s.pid("a")!;
    await s.stop(3_000);
    expect(() => process.kill(pid, 0)).toThrow();
    expect(log).toEqual(["process_started", "process_ended", "process_started"]);
  });
});
