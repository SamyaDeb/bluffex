// The adapter against public Table and Hand bytes recorded on devnet-tee
// (tests/devnet/record-hands.ts). Void, split and short stack did not occur in the
// recording; those cases are the recorded settled hand with only the named fields changed.
import { PublicKey } from "@solana/web3.js";
import { decode, fromBase64, has, legalActions, seatsOf, STATE, type Hand, type Table } from "@bluffex/protocol";
import { describe, expect, it } from "vitest";
import fixtures from "./fixtures/hands.json";
import { choreFor, stageOf, toTableView } from "./view";

type Snap = { table: Table; hand: Hand; me: PublicKey };
const snap = (label: string): Snap => {
  const s = (fixtures.snapshots as Record<string, { table: string; hand: string; hero: string }>)[label];
  if (!s) throw new Error(`no recorded snapshot "${label}"`);
  return { table: decode("Table", fromBase64(s.table)), hand: decode("Hand", fromBase64(s.hand)), me: new PublicKey(s.hero) };
};
const OFFSET = 250;
const view = (s: Snap, cards: [number, number] | null = null, me: PublicKey | null = s.me) => toTableView({ table: s.table, hand: s.hand, me, cards, offsetMs: OFFSET });
const heroSeat = (s: Snap) => s.table.seats.findIndex((x) => x.wallet.equals(s.me));

describe("recorded states", () => {
  it("covers every state and street of a real hand", () => {
    for (const l of ["waiting", "seeding", "dealing", "betting-preflop", "capture-p0", "capture-p1", "betting-flop", "capture-p2", "betting-turn", "capture-p3", "betting-river", "reveal", "fold_win", "settled-showdown", "settled-fold_win", "timeout", "sat-out"]) expect(() => snap(l)).not.toThrow();
  });
  it("no cards on the table before the deal, and no next-hand time without two players", () => {
    for (const l of ["waiting", "seeding", "dealing"]) {
      const v = view(snap(l));
      expect(v.stage).toBe("waiting");
      expect(v.heroCards).toBeNull();
      expect(v.actor).toBeNull();
      expect(v.seats.every((s) => !s || s.revealed === null)).toBe(true);
    }
  });
  it("streets come from the Hand", () => {
    expect(view(snap("betting-preflop")).street).toBe("preflop");
    expect(view(snap("betting-flop")).street).toBe("flop");
    expect(view(snap("betting-turn")).street).toBe("turn");
    expect(view(snap("betting-river")).street).toBe("river");
  });
  it("price windows: P0 and P1 share the flop window, then one window per street, on chain time", () => {
    const p0 = snap("capture-p0"), v0 = view(p0);
    expect(v0.stage).toBe("window");
    expect(v0.window).toMatchObject({ key: "p1", label: "FLOP", endsAt: (p0.hand.target + 5) * 1000 - OFFSET });
    expect(v0.prices.p0).toBeNull();
    const v1 = view(snap("capture-p1"));
    expect(v1.window).toMatchObject({ key: "p1", label: "FLOP" });
    expect(v1.prices.p0?.price).toBe(Number(snap("capture-p1").hand.prices[0]));
    expect(view(snap("capture-p2")).window).toMatchObject({ key: "p2", label: "TURN" });
    const p3 = snap("capture-p3");
    expect(view(p3).window).toMatchObject({ key: "p3", label: "RIVER", endsAt: p3.hand.target * 1000 - OFFSET });
  });
});

describe("turns and legal actions", () => {
  it("on the player's turn: the protocol's legal actions, the on-chain deadline plus the offset", () => {
    const s = snap("betting-my-turn"), seat = heroSeat(s), v = view(s, [1, -2]);
    const l = legalActions(s.table, s.hand, seat);
    expect(v.actor).toBe(seat);
    expect(v.heroLegal).toEqual({ fold: l.fold, check: l.check, call: l.call === null ? null : Number(l.call), bet: l.bet === null ? null : Number(l.bet), raise: l.raise === null ? null : Number(l.raise) });
    expect(v.actionDeadline).toBe(s.hand.deadline * 1000 - OFFSET);
    expect(v.heroCards).toEqual([1, -2]);
  });
  it("on another seat's turn: no action bar, the actor's ring and timer", () => {
    const s = snap("betting-other-turn"), v = view(s);
    expect(v.heroLegal).toBeNull();
    expect(v.actor).toBe(s.hand.actor);
    expect(v.seats[s.hand.actor]!.isActor).toBe(true);
  });
  it("a timeout is shown as the clock's check or fold", () => {
    const s = snap("timeout"), v = view(s), timed = s.hand.lastActions.findIndex((a) => a & 0x80);
    expect(v.seats[timed]!.last?.kind).toMatch(/^timeout-(check|fold)$/);
  });
  it("blinds are shown on the first pre-flop turn, and bets sum to the pot", () => {
    const s = snap("betting-preflop"), v = view(s);
    expect(v.seats[s.hand.smallBlindSeat]!.blind).toBe("SB");
    expect(v.seats[s.hand.bigBlindSeat]!.blind).toBe("BB");
    const committed = s.hand.committedHand.reduce((a, b) => a + Number(b), 0);
    expect(v.totalPot).toBe(committed);
    expect(v.pot + v.seats.reduce((a, x) => a + (x?.bet ?? 0), 0)).toBe(committed);
  });
});

describe("ends of a hand", () => {
  it("fold win: no cards shown, the program's payout", () => {
    const s = snap("settled-fold_win"), v = view(s), r = s.hand.lastResult;
    expect(v.stage).toBe("foldWin");
    expect(v.result?.kind).toBe("foldWin");
    expect(v.seats.every((x) => !x || x.revealed === null)).toBe(true);
    const w = seatsOf(r.winners)[0];
    expect(v.result!.payouts[w]).toBe(Number(r.payouts[w]));
    expect(v.seats[w]!.isWinner).toBe(true);
  });
  it("showdown: only revealed seats show cards, scores and winners from last_result", () => {
    const s = snap("settled-showdown"), v = view(s), r = s.hand.lastResult;
    expect(v.stage).toBe("showdown");
    for (const x of v.seats) if (x) expect(x.revealed !== null).toBe(has(r.revealed, x.seat));
    for (const w of seatsOf(r.winners)) expect(v.seats[w]!.isWinner).toBe(true);
    for (const x of v.seats) if (x && has(r.revealed, x.seat)) expect(x.scorePct).toBeCloseTo((Number(r.scores[x.seat]) * 100) / Number(r.prices[0]), 9);
    expect(v.prices.p3?.price).toBe(Number(r.prices[3]));
  });
  it("reveal: cards appear one seat at a time as they are revealed", () => {
    const s = snap("reveal-some-shown"), v = view(s);
    expect(s.hand.state).toBe(STATE.REVEAL);
    for (const x of v.seats) if (x) expect(x.revealed !== null).toBe(has(s.hand.revealed, x.seat));
    expect(v.result).toBeNull();
  });
  it("void (derived): everyone refunded, no rake, no cards", () => {
    const s = snap("settled-showdown"), r = s.hand.lastResult;
    const hand = { ...s.hand, lastResult: { ...r, end: 3, winners: 0, revealed: 0, rake: 0n, payouts: [0n, 0n, 0n, 0n], refunds: r.contributions } };
    const v = view({ ...s, hand });
    expect(v.stage).toBe("void");
    expect(v.result).toMatchObject({ kind: "void", winners: [], rake: 0 });
    for (const seat of seatsOf(r.dealtIn)) if (r.contributions[seat] > 0n) expect(v.result!.refunds[seat]).toBe(Number(r.contributions[seat]));
    expect(v.seats.every((x) => !x || (x.revealed === null && (x.net ?? 0) === 0))).toBe(true);
  });
  it("split (derived): two winners", () => {
    const s = snap("settled-showdown"), r = s.hand.lastResult, [a, b] = seatsOf(r.dealtIn);
    expect(view({ ...s, hand: { ...s.hand, lastResult: { ...r, winners: (1 << a) | (1 << b) } } }).result?.kind).toBe("split");
  });
  it("a result that belongs to an older hand is not shown", () => {
    const s = snap("settled-showdown");
    expect(view({ ...s, hand: { ...s.hand, handNumber: s.hand.handNumber + 1n } }).result).toBeNull();
  });
});

describe("seats", () => {
  it("sat out (G23) after two timeouts", () => {
    const s = snap("sat-out");
    expect(view(s).seats[heroSeat(s)]!.status).toBe("sittingOut");
  });
  it("short stack (derived, G24): the stack the program holds, sat out", () => {
    const s = snap("settled-showdown"), seat = heroSeat(s), seats = s.table.seats.map((x, i) => (i === seat ? { ...x, stack: s.table.limits.minToDeal - 1n, satOut: true } : x));
    const v = view({ ...s, table: { ...s.table, seats } });
    expect(v.seats[seat]).toMatchObject({ status: "sittingOut", stack: Number(s.table.limits.minToDeal) - 1 });
  });
  it("bots are labelled, the viewer is You, and a spectator sees no cards and no buttons", () => {
    const s = snap("betting-my-turn"), v = view(s, [3, 3]);
    for (const x of v.seats) if (x) expect(x.isBot).toBe(s.table.seats[x.seat].isBot);
    expect(v.seats[heroSeat(s)]!.name).toBe("You");
    const spectator = view(s, [3, 3], null);
    expect(spectator.heroSeat).toBeNull();
    expect(spectator.heroCards).toBeNull();
    expect(spectator.heroLegal).toBeNull();
  });
  it("cards given for another hand are not shown", () => {
    const s = snap("betting-flop"), seat = heroSeat(s);
    const out = toTableView({ table: s.table, hand: { ...s.hand, dealtIn: s.hand.dealtIn & ~(1 << seat) }, me: s.me, cards: [1, 1], offsetMs: 0 });
    expect(out.heroCards).toBeNull();
  });
  it("stage names follow the program's states", () => {
    expect(stageOf(snap("fold_win").hand)).toBe("betting");
    expect(stageOf(snap("reveal").hand)).toBe("betting");
  });
});

describe("the client's own chores", () => {
  it("entropy in Seeding, open the cards once dealt, reveal in Reveal, then record the result", () => {
    const seed = snap("seeding"), seat = heroSeat(seed);
    if (has(seed.hand.eligible, seat) && !has(seed.hand.submitted, seat)) expect(choreFor(seed.table, seed.hand, seat, null, null)).toBe("entropy");
    const betting = snap("betting-flop"), bs = heroSeat(betting);
    if (has(betting.hand.dealtIn, bs) && !has(betting.hand.folded, bs)) {
      expect(choreFor(betting.table, betting.hand, bs, null, null)).toBe("open");
      expect(choreFor(betting.table, betting.hand, bs, betting.hand.handNumber, null)).toBeNull();
    }
    const reveal = snap("reveal"), rs = heroSeat(reveal);
    if (has(reveal.hand.dealtIn, rs) && !has(reveal.hand.folded, rs) && !has(reveal.hand.revealed, rs)) expect(choreFor(reveal.table, reveal.hand, rs, reveal.hand.handNumber, null)).toBe("reveal");
    const done = snap("settled-showdown"), ds = heroSeat(done), r = done.hand.lastResult;
    if (has(r.dealtIn, ds)) {
      expect(choreFor(done.table, done.hand, ds, done.hand.handNumber, null)).toBe("record");
      expect(choreFor(done.table, done.hand, ds, done.hand.handNumber, r.handNumber)).toBeNull();
    }
    expect(choreFor(done.table, done.hand, -1, null, null)).toBeNull();
  });
});
