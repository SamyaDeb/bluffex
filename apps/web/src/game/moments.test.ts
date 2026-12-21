import { describe, expect, it } from "vitest";
import { cardAttributes, claimMessage, countMoments, emptyMoments, MOMENT_IDS, MOMENTS, practiceHand, PRACTICE_WALLET } from "./moments";

const P0 = 15_000_000_000;
const view = (o: object) => ({
  handNumber: 3,
  heroSeat: 0,
  seats: [{ isBot: false, revealed: null }, { isBot: true, revealed: null }, null, null],
  result: { kind: "foldWin", winners: [0] },
  prices: { p0: { price: P0 }, p1: null, p2: null, p3: null },
  ...o,
});

describe("moment rules shared with the service", () => {
  it("names are honest: nothing claims a bluff", () => {
    expect(MOMENT_IDS.length).toBeGreaterThanOrEqual(6);
    for (const id of MOMENT_IDS) expect(`${id} ${MOMENTS[id].name} ${MOMENTS[id].about}`.toLowerCase()).not.toMatch(/bluff/);
  });
  it("a practice fold win maps to the hero as 'practice-you', and other seats as bots", () => {
    const p = practiceHand(view({}))!;
    expect(p.hand.end).toBe(2);
    expect(p.seats[0]).toEqual({ wallet: PRACTICE_WALLET, isBot: false });
    expect(p.seats[1].isBot).toBe(true);
    const s = emptyMoments();
    expect(countMoments(s, p.hand, p.seats)!.earned.map((e) => e.moment)).toEqual(expect.arrayContaining(["first_win", "took_it_down"]));
  });
  it("a practice showdown with revealed Flat cards gives 'Won with Flat'; no result, nothing", () => {
    const v = view({ result: { kind: "showdown", winners: [0] }, seats: [{ isBot: false, revealed: [2, -2] }, { isBot: true, revealed: [1, 1] }, null, null], prices: { p0: { price: P0 }, p1: { price: P0 }, p2: { price: P0 }, p3: { price: P0 - 3000 } } });
    const p = practiceHand(v)!, s = emptyMoments();
    countMoments(s, p.hand, p.seats);
    expect(s.wallets[PRACTICE_WALLET].earned.won_with_flat).toBeDefined();
    expect(practiceHand(view({ result: null }))).toBeNull();
  });
  it("the claim message and the card's attributes carry table, hand and moment", () => {
    const e = { moment: "first_win" as const, table: "7", hand: "12", points: null, moveBps: 1.5 };
    expect(claimMessage("W", e)).toContain("table: 7\nhand: 12");
    expect(cardAttributes(e)).toEqual(expect.arrayContaining([{ key: "points", value: "not shown" }, { key: "hand", value: "12" }, { key: "network", value: "devnet" }]));
  });
});

describe("hot streak across missed hands", () => {
  const hand = (n: number, winners: number) => ({ table: "7", handNumber: BigInt(n), end: 2, dealtIn: 0b0011, winners, revealed: 0, players: ["A", "B", "", ""], cards: [[0, 0], [0, 0], [0, 0], [0, 0]], prices: [BigInt(P0), 0n, 0n, 0n] });
  const seats = [{ wallet: "A", isBot: false }, { wallet: "B", isBot: false }];
  it("three wins in a row earn it", () => {
    const s = emptyMoments();
    for (const n of [1, 2, 3]) countMoments(s, hand(n, 0b0001), seats);
    expect(s.wallets.A.earned.hot_streak).toBeDefined();
  });
  it("a gap in hand numbers resets the streak, so a missed loss cannot grant it", () => {
    const s = emptyMoments();
    countMoments(s, hand(1, 0b0001), seats);
    countMoments(s, hand(2, 0b0001), seats);
    countMoments(s, hand(4, 0b0001), seats); // hand 3 never counted
    expect(s.wallets.A.streak).toBe(1);
    expect(s.wallets.A.earned.hot_streak).toBeUndefined();
    countMoments(s, hand(5, 0b0001), seats);
    countMoments(s, hand(6, 0b0001), seats);
    expect(s.wallets.A.earned.hot_streak).toBeDefined();
  });
  it("the reset covers seated wallets even if they were not dealt into the later hand", () => {
    const s = emptyMoments();
    countMoments(s, hand(1, 0b0010), seats);
    countMoments(s, hand(2, 0b0010), seats);
    countMoments(s, { ...hand(9, 0b0001), dealtIn: 0b0001, players: ["A", "", "", ""] }, seats);
    expect(s.wallets.B.streak).toBe(0);
  });
});

describe("Cash Out in moments", () => {
  const showdown = (locks: number[] | undefined, revealed = 0b0011) => ({
    table: "7", handNumber: 5n, end: 1, dealtIn: 0b0011, winners: 0b0001, revealed, players: ["A", "B", "", ""],
    cards: [[3, 1], [-3, 1], [0, 0], [0, 0]],
    prices: [BigInt(P0), BigInt(P0 + 3_000_000), BigInt(P0 + 6_000_000), BigInt(P0 - 1_500_000)],
    locks,
  });
  const people = [{ wallet: "A", isBot: false }, { wallet: "B", isBot: false }];
  it("a revealed winner who locked at TURN scores to P2: LONG 4× at +4 bp is +16 pts", () => {
    const s = emptyMoments();
    countMoments(s, showdown([2, 0, 0, 0]), people);
    expect(s.wallets.A.earned.first_win?.points).toBe(16);
    expect(s.wallets.A.earned.first_win?.moveBps).toBe(1); // the market's move is still P3 − P0
  });
  it("a lock on a seat that was not revealed is ignored; no locks means P3", () => {
    const s = emptyMoments();
    countMoments(s, showdown([2, 0, 0, 0], 0b0010), people);
    expect(s.wallets.A.earned.first_win?.points).toBeNull();
    const t = emptyMoments();
    countMoments(t, showdown(undefined), people);
    expect(t.wallets.A.earned.first_win?.points).toBe(-4);
  });
  it("a practice showdown carries the hero's shown lock", () => {
    const v = view({ result: { kind: "showdown", winners: [0] }, seats: [{ isBot: false, revealed: [3, 1], cashedOut: "flop" }, { isBot: true, revealed: [-3, 1], cashedOut: null }, null, null], prices: { p0: { price: P0 }, p1: { price: P0 + 3_000_000 }, p2: { price: P0 }, p3: { price: P0 } } });
    const p = practiceHand(v)!;
    expect(p.hand.locks).toEqual([1, 0, 0, 0]);
  });
});
