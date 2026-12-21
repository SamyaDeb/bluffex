import { decode, fromBase64, STATE, type Hand, type Table } from "@bluffex/protocol";
import { ed25519 } from "@noble/curves/ed25519.js";
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import fixtures from "../../../apps/web/src/chain/fixtures/spectator.json";
import { claimMessage, countMoments, emptyMoments, moveBps, scorePoints, type PublicHand, type SeatNow } from "@/game/moments";
import { ClaimError, Claims, listFor, type ClaimStore, type Minter } from "../src/claim.ts";
import { publicHand } from "../src/read.ts";

const A = Keypair.generate(), B = Keypair.generate(), BOT = Keypair.generate(), C = Keypair.generate();
const [a, b, bot, c] = [A, B, BOT, C].map((k) => k.publicKey.toBase58());
const seats = (...s: [string, boolean][]): SeatNow[] => [0, 1, 2, 3].map((i) => (s[i] ? { wallet: s[i][0], isBot: s[i][1] } : { wallet: "", isBot: false }));
const P0 = 15_000_000_000n;
const hand = (n: number, o: Partial<PublicHand>): PublicHand => ({
  table: "7", handNumber: BigInt(n), end: 1, dealtIn: 0b0111, winners: 0b0001, revealed: 0, players: [a, b, bot, ""], cards: [[0, 0], [0, 0], [0, 0], [0, 0]],
  prices: [P0, P0 + 1_000_000n, P0 + 2_000_000n, P0 + 6_000_000n], ...o,
});
const now = seats([a, false], [b, false], [bot, true]);

describe("moments from public results", () => {
  it("scores points the way the meter does", () => {
    expect(scorePoints(3, P0, P0 + 6_000_000n)).toBe(12); // Long 3× on +4 bp
    expect(scorePoints(-4, P0, P0 + 6_000_000n)).toBe(-16);
    expect(scorePoints(0, P0, P0 + 6_000_000n)).toBe(0);
    expect(scorePoints(2, 0n, P0)).toBeNull();
    expect(moveBps(P0, P0 - 6_000_000n)).toBe(4);
  });

  it("a fold win is 'Took it down', never anything about the cards, and has no points", () => {
    const s = emptyMoments();
    const r = countMoments(s, hand(1, { end: 2, winners: 0b0010 }), now)!;
    expect(r.earned).toEqual(expect.arrayContaining([{ wallet: b, moment: "first_win" }, { wallet: b, moment: "took_it_down" }]));
    expect(r.earned.some((e) => e.moment === "won_with_flat" || e.moment === "river_comeback")).toBe(false);
    expect(s.wallets[b].earned.took_it_down!.points).toBeNull();
  });

  it("'Won with Flat' only at showdown with revealed Flat cards", () => {
    const s = emptyMoments();
    countMoments(s, hand(1, { revealed: 0b0011, cards: [[3, -3], [1, 1], [0, 0], [0, 0]] }), now);
    expect(s.wallets[a].earned.won_with_flat).toMatchObject({ hand: "1", points: 0 });
    // a fold win with unknown cards never counts as Flat
    const t = emptyMoments();
    countMoments(t, hand(1, { end: 2, revealed: 0 }), now);
    expect(t.wallets[a].earned.won_with_flat).toBeUndefined();
  });

  it("River comeback: behind at the turn on the revealed hands, ahead at the close", () => {
    const s = emptyMoments();
    // P2 below P0 (Short ahead), P3 above (Long wins)
    countMoments(s, hand(1, { revealed: 0b0011, cards: [[2, 1], [-2, -1], [0, 0], [0, 0]], prices: [P0, P0, P0 - 3_000_000n, P0 + 3_000_000n] }), now);
    expect(s.wallets[a].earned.river_comeback).toBeDefined();
    const t = emptyMoments();
    countMoments(t, hand(1, { revealed: 0b0011, cards: [[2, 1], [-2, -1], [0, 0], [0, 0]], prices: [P0, P0, P0 + 1_000_000n, P0 + 3_000_000n] }), now);
    expect(t.wallets[a].earned.river_comeback).toBeUndefined();
  });

  it("bots earn nothing, whatever they win, and are told apart by the program's flag only", () => {
    const s = emptyMoments();
    const r = countMoments(s, hand(1, { winners: 0b0100 }), now)!;
    expect(r.bots).toEqual([bot]);
    expect(s.wallets[bot]).toBeUndefined();
    // a person in a seat flagged as a bot is a bot here; a "bot" name means nothing
    const t = emptyMoments();
    countMoments(t, hand(1, { winners: 0b0001 }), seats([a, true], [b, false], [bot, false]));
    expect(t.wallets[a]).toBeUndefined();
  });

  it("void hands earn nothing; each hand counts once; hot streak after three wins; biggest move keeps the largest until minted", () => {
    const s = emptyMoments();
    expect(countMoments(s, hand(1, { end: 3, winners: 0 }), now)!.earned).toEqual([]);
    expect(countMoments(s, hand(1, {}), now)).toBeNull();
    countMoments(s, hand(2, {}), now);
    countMoments(s, hand(3, { prices: [P0, 0n, 0n, P0 + 9_000_000n] }), now);
    expect(s.wallets[a].earned.hot_streak).toBeUndefined();
    countMoments(s, hand(4, { prices: [P0, 0n, 0n, P0 + 1_500_000n] }), now);
    expect(s.wallets[a].earned.hot_streak).toMatchObject({ hand: "4" });
    expect(s.wallets[a].earned.biggest_move).toMatchObject({ hand: "3", moveBps: 6 });
    s.frozen[a] = ["biggest_move"];
    countMoments(s, hand(5, { prices: [P0, 0n, 0n, P0 + 30_000_000n] }), now);
    expect(s.wallets[a].earned.biggest_move).toMatchObject({ hand: "3" });
    expect(s.wallets[a].streak).toBe(4);
    countMoments(s, hand(6, { winners: 0b0010 }), now);
    expect(s.wallets[a].streak).toBe(0);
  });

  it("an unplaced wallet is never counted", () => {
    const s = emptyMoments();
    const r = countMoments(s, hand(1, { players: [c, b, bot, ""] }), now)!;
    expect(r.unclassified).toEqual([c]);
    expect(s.wallets[c]).toBeUndefined();
  });
});

describe("recorded public hands from devnet (house table 7)", () => {
  type Snap = { label: string; table: Table; hand: Hand };
  const all: Snap[] = Object.entries(fixtures.snapshots as Record<string, { table: string; hand: string }>).map(([label, s]) => ({ label, table: decode("Table", fromBase64(s.table)), hand: decode("Hand", fromBase64(s.hand)) }));
  const settled = (p: string) => all.find((x) => x.label.startsWith(p + ":") && x.hand.state === STATE.SETTLED && x.hand.lastResult.handNumber === x.hand.handNumber)!;
  const seatsOf = (t: Table) => t.seats.map((s) => ({ wallet: s.wallet.toBase58(), isBot: s.isBot }));

  it("the house bots never earn a moment in any recorded hand", () => {
    for (const p of ["showdown", "fold_win", "void"]) {
      const s = settled(p), st = emptyMoments();
      const r = countMoments(st, publicHand(7n, s.hand.lastResult), seatsOf(s.table))!;
      expect(r, p).not.toBeNull();
      expect(r.earned.filter((e) => s.table.seats.some((x) => x.isBot && x.wallet.toBase58() === e.wallet)), p).toEqual([]);
    }
  });
  it("a lock reaches the rules only for a revealed seat", () => {
    const s = settled("showdown");
    const r = { ...s.hand.lastResult, locks: [2, 2, 2, 2] };
    const h = publicHand(7n, r);
    h.locks!.forEach((l, i) => expect(l).toBe((h.revealed >> i) & 1 ? 2 : 0));
    expect(publicHand(7n, s.hand.lastResult).locks).toEqual([0, 0, 0, 0]); // recorded before Cash Out
  });
  it("only revealed cards reach the rules", () => {
    const s = settled("showdown"), h = publicHand(7n, s.hand.lastResult);
    h.cards.forEach((c, i) => {
      if (!((h.revealed >> i) & 1)) expect(c).toEqual([0, 0]);
    });
    expect(settled("void").hand.lastResult.end).toBe(3);
    expect(countMoments(emptyMoments(), publicHand(7n, settled("void").hand.lastResult), seatsOf(settled("void").table))!.earned).toEqual([]);
  });
  it("as if a person held a recorded winning seat, the fold win is 'Took it down' and nothing more about cards", () => {
    const s = settled("fold_win"), r = s.hand.lastResult;
    const seat = [0, 1, 2, 3].find((i) => (r.winners >> i) & 1)!;
    const people = seatsOf(s.table).map((x, i) => (i === seat ? { ...x, isBot: false } : x));
    const st = emptyMoments();
    countMoments(st, publicHand(7n, r), people);
    const e = st.wallets[r.players[seat].toBase58()].earned;
    expect(Object.keys(e).sort()).toEqual(expect.arrayContaining(["first_win", "took_it_down"]));
    expect(e.won_with_flat).toBeUndefined();
    expect(e.took_it_down!.points).toBeNull();
  });
});

describe("claims", () => {
  const setup = () => {
    const minted: string[] = [], logs: string[] = [];
    const minter: Minter = { mint: async (w, e) => (minted.push(`${w}:${e.moment}`), await new Promise((r) => setTimeout(r, 20)), { asset: `asset-${minted.length}`, signature: `sig-${minted.length}` }) };
    const store: ClaimStore = { state: emptyMoments(), minted: {}, save: () => {} };
    countMoments(store.state, hand(1, { end: 2 }), now);
    const claims = new Claims(store, minter, (ev, f) => logs.push(JSON.stringify({ ev, ...f })));
    return { minted, logs, store, claims };
  };
  const sign = (k: Keypair, msg: string) => Buffer.from(ed25519.sign(new TextEncoder().encode(msg), k.secretKey.slice(0, 32))).toString("base64");

  it("the seat wallet's signature mints once, even when claimed twice at the same time", async () => {
    const { minted, store, claims } = setup();
    const item = listFor(store, a).moments.find((m) => m.moment === "took_it_down")!;
    expect(item.message).toBe(claimMessage(a, { moment: "took_it_down", table: "7", hand: "1" }));
    const sig = sign(A, item.message!);
    const [x, y] = await Promise.all([claims.claim(a, "took_it_down", sig), claims.claim(a, "took_it_down", sig)]);
    expect(x.asset).toBe(y.asset);
    expect(minted).toEqual([`${a}:took_it_down`]);
    const again = await claims.claim(a, "took_it_down", "anything");
    expect(again).toMatchObject({ asset: x.asset, already: true });
    expect(listFor(store, a).moments.find((m) => m.moment === "took_it_down")!.minted).toMatchObject({ asset: x.asset });
  });

  it("refuses another key (a session key), another moment's message, the unearned and bots", async () => {
    const { minted, claims, store } = setup();
    const msg = claimMessage(a, { moment: "took_it_down", table: "7", hand: "1" });
    await expect(claims.claim(a, "took_it_down", sign(B, msg))).rejects.toMatchObject({ status: 401 });
    await expect(claims.claim(a, "first_win", sign(A, msg))).rejects.toMatchObject({ status: 401 });
    await expect(claims.claim(b, "first_win", sign(B, claimMessage(b, { moment: "first_win", table: "7", hand: "1" })))).rejects.toMatchObject({ status: 404 });
    await expect(claims.claim(bot, "first_win", "x")).rejects.toMatchObject({ status: 403 });
    await expect(claims.claim(a, "bluff", "x")).rejects.toBeInstanceOf(ClaimError);
    await expect(claims.claim("not-a-key", "first_win", "x")).rejects.toMatchObject({ status: 400 });
    expect(listFor(store, bot)).toMatchObject({ bot: true, moments: [] });
    expect(minted).toEqual([]);
  });

  it("logs public facts only: no signatures from players, no secret keys", async () => {
    const { logs, claims } = setup();
    const sig = sign(A, claimMessage(a, { moment: "first_win", table: "7", hand: "1" }));
    await claims.claim(a, "first_win", sig);
    const text = logs.join("\n");
    expect(text).not.toContain(sig);
    for (const k of [A, B]) {
      expect(text).not.toContain(Buffer.from(k.secretKey).toString("base64"));
      expect(text).not.toContain(JSON.stringify(Array.from(k.secretKey)).slice(1, 40));
    }
    expect(text).toContain("first_win");
  });
});
