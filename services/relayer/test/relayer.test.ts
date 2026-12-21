import { Keypair } from "@solana/web3.js";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-ignore the practice table's bots, outside this package
import { botDecide } from "../../../apps/web/src/mock/bots";
import { keyFromRef, lock, readKey, reason } from "../src/common.ts";
import { Refused, serve, u64Field, walletField } from "../src/http.ts";
import { clientIp, HOUR, ipGroup, Limits } from "../src/limits.ts";
import { decide, lockChoice, points } from "../src/strategy.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relayer-"));
afterAll(() => fs.rmSync(dir, { recursive: true }));
const rules = { perWallet: 1, perIp: 1, total: 3 };

describe("limits", () => {
  it("once per hour per wallet and per IP, also after a restart", () => {
    let now = 1_000;
    const open = () => new Limits(dir, "a", () => now), first = open();
    expect(first.take("faucet", "w1", "1.1.1.1", rules).ok).toBe(true);
    const again = open();
    expect(again.take("faucet", "w1", "2.2.2.2", rules)).toMatchObject({ ok: false, limit: "wallet", retryAfter: 3600 });
    expect(again.take("faucet", "w2", "1.1.1.1", rules)).toMatchObject({ ok: false, limit: "ip" });
    expect(again.take("other", "w1", "1.1.1.1", rules).ok).toBe(true);
    now += HOUR;
    expect(again.take("faucet", "w1", "1.1.1.1", rules).ok).toBe(true);
  });
  it("has a global cap, and takes back what was never sent", () => {
    const l = new Limits(dir, "b", () => 5), takes = ["1", "2", "3"].map((x) => l.take("faucet", "w" + x, "9.9.9." + x, rules));
    expect(takes.every((t) => t.ok)).toBe(true);
    expect(l.take("faucet", "w4", "9.9.9.4", rules)).toMatchObject({ limit: "total" });
    if (takes[0].ok) takes[0].undo();
    expect(l.take("faucet", "w4", "9.9.9.4", rules).ok).toBe(true);
  });
  it("stores no wallet and no address, and deletes entries after their hour", () => {
    let now = 5;
    const l = new Limits(dir, "c", () => now), file = path.join(dir, "c-limits.json");
    l.take("faucet", "WALLET", "203.0.113.7", rules);
    expect(fs.readFileSync(file, "utf8")).not.toMatch(/WALLET|203\.0/);
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toHaveLength(1);
    now += HOUR;
    l.forget();
    expect(fs.readFileSync(file, "utf8")).toBe("[]");
    expect(fs.statSync(path.join(dir, "c-hash.key")).mode & 0o077).toBe(0);
  });
  it("groups addresses and believes a proxy only when told to", () => {
    expect(ipGroup("::ffff:1.2.3.4")).toBe("1.2.3.4");
    expect(ipGroup("2001:db8:1:2:aaaa::1")).toBe(ipGroup("2001:0db8:1:2::9"));
    expect(ipGroup("2001:db8:1:3::1")).not.toBe(ipGroup("2001:db8:1:2::1"));
    expect(ipGroup("::1")).toBe("0:0:0:0::/64");
    expect(clientIp("10.0.0.1", "6.6.6.6", 0)).toBe("10.0.0.1");
    expect(clientIp("10.0.0.1", "6.6.6.6, 7.7.7.7", 1)).toBe("7.7.7.7"); // 6.6.6.6 is what the client claims
    expect(clientIp("10.0.0.1", undefined, 1)).toBe("10.0.0.1");
  });
});

describe("processes and keys", () => {
  it("only one instance; a killed one leaves no lock behind", () => {
    process.env.RELAYER_STATE_DIR = dir;
    const file = path.join(dir, "faucet.lock");
    fs.writeFileSync(file, String(spawnSync("true").pid)); // a process that has ended
    lock("faucet");
    expect(fs.readFileSync(file, "utf8")).toBe(String(process.pid));
    expect(() => lock("faucet")).toThrow("already running");
  });
  it("takes keys only from private files", () => {
    const k = Keypair.generate(), file = path.join(dir, "k.json");
    fs.writeFileSync(file, JSON.stringify([...k.secretKey]), { mode: 0o600 });
    process.env.TEST_REF = "file:" + file;
    expect(keyFromRef("TEST_REF").publicKey.equals(k.publicKey)).toBe(true);
    fs.chmodSync(file, 0o644);
    expect(() => readKey(file)).toThrow("others may read");
    process.env.TEST_REF = JSON.stringify([...k.secretKey]);
    expect(() => keyFromRef("TEST_REF")).toThrow(/^TEST_REF must be file:/);
  });
  it("keeps foreign error texts out of logs", () => {
    expect(reason(new Error("https://x/?token=secret"))).toBe("Error");
  });
});

describe("http", () => {
  it("answers refusals plainly and hides other errors", async () => {
    const routes = { "POST /a": async (b: any, ip: string) => ({ w: walletField(b, "wallet").toBase58(), n: u64Field(b, "n").toString(), ip }), "POST /b": async () => { throw new Error("token=secret"); }, "POST /c": async () => { throw new Refused(429, "wait", 7); } };
    const s: http.Server = serve(0, routes, () => {});
    await new Promise((r) => s.once("listening", r));
    const url = `http://127.0.0.1:${(s.address() as any).port}`, post = (p: string, body: string) => fetch(url + p, { method: "POST", body, headers: { "x-forwarded-for": "6.6.6.6" } });
    const wallet = Keypair.generate().publicKey.toBase58(), ok = await post("/a", JSON.stringify({ wallet, n: "18446744073709551615" }));
    expect(await ok.json()).toEqual({ w: wallet, n: "18446744073709551615", ip: "127.0.0.1" });
    for (const bad of ["{", "[]", "{}", JSON.stringify({ wallet, n: "18446744073709551616" }), JSON.stringify({ wallet, n: "-1" }), JSON.stringify({ wallet: "x", n: "1" })]) expect((await post("/a", bad)).status).toBe(400);
    expect((await post("/a", "x".repeat(5_000))).status).toBe(413);
    expect(await (await post("/b", "{}")).text()).not.toContain("secret");
    const wait = await post("/c", "{}");
    expect([wait.status, wait.headers.get("retry-after")]).toEqual([429, "7"]);
    expect((await fetch(url + "/a")).status).toBe(404);
    s.close();
  });
});

describe("strategy", () => {
  it("decides exactly like the practice table's bots", () => {
    let n = 0;
    const legals = [{ check: true, call: null, bet: 1, raise: null }, { check: false, call: 1, bet: null, raise: 2 }, { check: false, call: 2, bet: null, raise: null }, { check: true, call: null, bet: null, raise: 2 }];
    const big = (x: number | null) => (x === null ? null : BigInt(x));
    for (const a of [-5, -3, -1, 0, 1, 3, 5]) for (const b of [-4, -1, 0, 1, 2, 5]) for (const l of legals) for (const live of [null, 99_900, 99_990, 100_000, 100_020, 100_200]) for (const bluffed of [true, false]) for (const r of [0.05, 0.15, 0.5]) {
      const theirs = botDecide({ cards: [a, b] as any, legal: { fold: true, ...l } as any, p0: live === null ? null : 100_000, livePrice: live, bluffedThisHand: bluffed, rand: () => r });
      const ours = decide({ cards: [a, b], legal: { fold: true, check: l.check, call: big(l.call), bet: big(l.bet), raise: big(l.raise) }, p0: live === null ? 0n : 100_000n, live: big(live), bluffed, random: () => r });
      expect(ours).toEqual(theirs);
      n++;
    }
    expect(n).toBeGreaterThan(5_000);
  });
  it("decides like the practice bots when locked too, on every street", () => {
    let n = 0;
    const legals = [{ check: true, call: null, bet: 2, raise: null }, { check: false, call: 2, bet: null, raise: 4 }, { check: false, call: 2, bet: null, raise: null }];
    const big = (x: number | null) => (x === null ? null : BigInt(x));
    for (const cards of [[3, 2], [-4, -1], [1, -1], [5, 5]]) for (const l of legals) for (const locked of [null, 99_900, 100_000, 100_100]) for (const street of [1, 2, 3]) for (const r of [0.05, 0.5, 0.9]) {
      const theirs = botDecide({ cards: cards as any, legal: { fold: true, ...l } as any, p0: 100_000, livePrice: 100_050, bluffedThisHand: false, rand: () => r, lockedPrice: locked, street });
      const ours = decide({ cards, legal: { fold: true, check: l.check, call: big(l.call), bet: big(l.bet), raise: big(l.raise) }, p0: 100_000n, live: 100_050n, bluffed: false, random: () => r, locked: big(locked), street });
      expect(ours).toEqual(theirs);
      n++;
    }
    expect(n).toBeGreaterThan(400);
  });
});

describe("Cash Out policy (own cards and public prices only)", () => {
  const P0 = 15_000_000_000n, bp = (n: number) => P0 + (P0 * BigInt(n)) / 10_000n;
  it("locks a positive turn score about 60% of the time, never a losing one", () => {
    let locked = 0;
    const rng = (() => { let a = 7; return () => ((a = (a * 1103515245 + 12345) % 2 ** 31) / 2 ** 31); })();
    for (let i = 0; i < 10_000; i++) locked += lockChoice({ cards: [2, 1], street: 2, p0: P0, price: bp(2), random: rng });
    expect(locked / 10_000).toBeGreaterThan(0.57);
    expect(locked / 10_000).toBeLessThan(0.63);
    for (const r of [0, 0.3, 0.59]) expect(lockChoice({ cards: [2, 1], street: 2, p0: P0, price: bp(-2), random: () => r })).toBe(0);
    expect(lockChoice({ cards: [2, -2], street: 2, p0: P0, price: bp(5), random: () => 0 })).toBe(0); // Flat scores 0
  });
  it("locks at the flop only on a large lead", () => {
    expect(points([2, 1], P0, bp(2))).toBeCloseTo(6);
    expect(lockChoice({ cards: [2, 1], street: 1, p0: P0, price: bp(2), random: () => 0 })).toBe(0); // +6 points
    expect(lockChoice({ cards: [3, 2], street: 1, p0: P0, price: bp(2), random: () => 0 })).toBe(1); // +10 points
    expect(lockChoice({ cards: [3, 2], street: 1, p0: P0, price: bp(2), random: () => 0.9 })).toBe(0); // randomness
    expect(lockChoice({ cards: [-3, -2], street: 1, p0: P0, price: bp(-2), random: () => 0 })).toBe(1); // a Short lead
  });
  it("never locks before the flop or on the river", () => {
    for (const street of [0, 3]) expect(lockChoice({ cards: [5, 5], street, p0: P0, price: bp(50), random: () => 0 })).toBe(0);
  });
  it("after locking a winning score it raises the river; a losing lock or a holder does not", () => {
    const legal = { fold: true, check: false, call: 2n, bet: null, raise: 4n };
    expect(decide({ cards: [1, 1], legal, p0: P0, live: bp(-5), bluffed: true, random: () => 0.5, locked: bp(1), street: 3 }).action).toBe("raise");
    expect(decide({ cards: [1, 1], legal, p0: P0, live: bp(-5), bluffed: true, random: () => 0.5, locked: bp(-1), street: 3 }).action).not.toBe("raise");
    expect(decide({ cards: [1, 1], legal, p0: P0, live: bp(1), bluffed: true, random: () => 0.5, locked: null, street: 3 }).action).toBe("call");
  });
  it("reads no other seat: its inputs are its cards, the street and two public prices", () => {
    expect(lockChoice.length).toBe(1);
    const keys = Object.keys({ cards: [1, 1], street: 2, p0: P0, price: P0 } satisfies Parameters<typeof lockChoice>[0]);
    expect(keys.sort()).toEqual(["cards", "p0", "price", "street"]);
  });
});

describe("house tables and funding", () => {
  it("counts a kind's own hourly cap below the overall one", async () => {
    const l = new Limits(dir, "tables", () => 9), r = { perWallet: 1, perIp: 2, total: 10, kindTotal: 2 };
    expect(l.take("table", "a", "1.1.1.1", r).ok).toBe(true);
    expect(l.take("table", "b", "1.1.1.1", r).ok).toBe(true);
    expect(l.take("table", "c", "1.1.1.2", r)).toMatchObject({ ok: false, limit: "total" });
    expect(l.take("ledger", "c", "1.1.1.2", { perWallet: 1, perIp: 5, total: 10 }).ok).toBe(true);
    expect(new Limits(dir, "tables2", () => 9).take("table", "a", "1.1.1.1", { ...r, perIp: 1 }).ok).toBe(true);
  });
  it("says how many new players the payers still cover, and when that is low", async () => {
    const { funding } = await import("../src/funding.ts");
    const rules = { perPlayer: { sponsor: 11_448_583, faucet: 764_475 }, floorLamports: 10_000_000, lowBelowPlayers: 10 };
    expect(funding({ sponsor: 0.234371494, faucet: 0.027706575 }, rules)).toEqual({ new_players_covered: 19, sol_status: "ok", low_below_players: 10 });
    expect(funding({ sponsor: 0.1, faucet: 1 }, rules)).toMatchObject({ new_players_covered: 7, sol_status: "low" });
    expect(funding({ sponsor: 0.005 }, rules)).toMatchObject({ new_players_covered: 0, sol_status: "low" });
    expect(funding({ other: 3 }, rules)).toMatchObject({ new_players_covered: null, sol_status: "not watched" });
  });
});
