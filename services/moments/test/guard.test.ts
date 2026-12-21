import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { ed25519 } from "@noble/curves/ed25519.js";
import { claimMessage, countMoments, emptyMoments, type PublicHand } from "@/game/moments";
import { Claims, type ClaimStore, type Minter } from "../src/claim.ts";
import { DEFAULT_RULES, Guard, lowSolFloor, solWarning, type GuardRules } from "../src/guard.ts";
import { HOUR } from "../../relayer/src/limits.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "moments-guard-"));
const rules: GuardRules = { list: { perWallet: 3, perIp: 5, total: 100 }, claim: { perWallet: 2, perIp: 3, total: 100 }, mintsPerHour: 2, cardCostSol: 0.0025 };
const pairs = Array.from({ length: 6 }, () => Keypair.generate());
const wallets = pairs.map((k) => k.publicKey.toBase58());
const keys = new Map(pairs.map((k) => [k.publicKey.toBase58(), k]));

describe("request limits on /moments and /claim", () => {
  it("refuses a wallet over its hourly limit with 429, and lets it back after the hour", () => {
    let t = 0;
    const g = new Guard(dir(), rules, () => t);
    for (let i = 0; i < 3; i++) g.request("list", wallets[0], "1.1.1.1");
    expect(() => g.request("list", wallets[0], "1.1.1.1")).toThrow(expect.objectContaining({ status: 429, message: "this wallet has to wait" }));
    t += HOUR + 1;
    expect(() => g.request("list", wallets[0], "1.1.1.1")).not.toThrow();
  });
  it("refuses one IP over its limit across many wallets", () => {
    const g = new Guard(dir(), rules, () => 0);
    for (let i = 0; i < 3; i++) g.request("claim", wallets[i], "2.2.2.2");
    expect(() => g.request("claim", wallets[4], "2.2.2.2")).toThrow(expect.objectContaining({ status: 429, message: "your network has to wait" }));
    expect(() => g.request("claim", wallets[4], "3.3.3.3")).not.toThrow();
  });
  it("list and claim are counted apart", () => {
    const g = new Guard(dir(), rules, () => 0);
    for (let i = 0; i < 3; i++) g.request("list", wallets[0], "4.4.4.4");
    expect(() => g.request("claim", wallets[0], "4.4.4.4")).not.toThrow();
  });
  it("the defaults leave room for one tab polling every 5 s for an hour", () => {
    expect(DEFAULT_RULES.list.perWallet).toBeGreaterThanOrEqual(720);
  });
});

describe("global hourly mint cap", () => {
  const hand = (players: string[]): PublicHand => ({ table: "7", handNumber: 1n, end: 2, dealtIn: 0b1111, winners: 0b1111, revealed: 0, players, cards: [[0, 0], [0, 0], [0, 0], [0, 0]], prices: [15_000_000_000n, 0n, 0n, 0n] });
  const setup = (alreadyOnChain = false) => {
    const minted: string[] = [];
    const minter: Minter = { mint: async (w, e) => (minted.push(`${w}:${e.moment}`), { asset: `a-${minted.length}`, signature: alreadyOnChain ? null : `s-${minted.length}` }) };
    const store: ClaimStore = { state: emptyMoments(), minted: {}, save: () => {} };
    const ws = wallets.slice(0, 4);
    countMoments(store.state, hand(ws), ws.map((w) => ({ wallet: w, isBot: false })));
    const g = new Guard(dir(), rules, () => 0);
    const claims = new Claims(store, minter, () => {}, (w) => g.mint(w));
    return { minted, store, claims, ws, g };
  };
  it("mints up to the cap, then refuses with 503 and leaves the moment claimable", async () => {
    const { minted, store, claims, ws } = setup();
    const run = (w: string) => mintDirect(claims, store, w);
    await run(ws[0]);
    await run(ws[1]);
    await expect(run(ws[2])).rejects.toMatchObject({ status: 503 });
    expect(minted).toHaveLength(2);
    expect(store.state.frozen[ws[2]]).toBeUndefined(); // not frozen by a refused claim
  });
  it("a card found already on chain does not use up the cap", async () => {
    const { minted, store, claims, ws } = setup(true);
    for (const w of ws) await mintDirect(claims, store, w);
    expect(minted).toHaveLength(4);
  });
});

/** A real claim, signed by the wallet's own key. */
async function mintDirect(claims: Claims, store: ClaimStore, wallet: string) {
  const k = keys.get(wallet)!;
  const e = store.state.wallets[wallet].earned.first_win!;
  const sig = Buffer.from(ed25519.sign(new TextEncoder().encode(claimMessage(wallet, e)), k.secretKey.slice(0, 32))).toString("base64");
  return claims.claim(wallet, "first_win", sig);
}

describe("/health warning", () => {
  it("warns below the cost of 10 cards, not above, and when the balance is unknown", () => {
    expect(lowSolFloor(DEFAULT_RULES)).toBeCloseTo(0.025);
    expect(solWarning(0.02, DEFAULT_RULES)).toMatch(/below the cost of 10 cards/);
    expect(solWarning(0.05, DEFAULT_RULES)).toBeNull();
    expect(solWarning(null, DEFAULT_RULES)).toMatch(/unknown/);
  });
});
