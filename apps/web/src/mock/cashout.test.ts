// Cash Out on the practice table (doc 02, "Cash Out"): the switch goes with the next action on
// the street, the clock's action holds, the score runs to the lock price, and only a revealed
// seat shows its lock. One scripted heads-up hand per test, fake timers, a price we set.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PriceTape } from "@/game/priceTape";
import type { ActionKind, Street, TableView } from "@/game/types";
import { MockEngine } from "./engine";

const HERO = 0, BOT = 1, OPEN = 15_000_000_000;
type Step = { cashOut?: boolean | "then-off"; act: ActionKind | "wait" };
/** The hero's steps per street, one per turn to act, in order; check or call when none left. */
type Plan = Partial<Record<Street, Step | Step[]>>;

async function play(plan: Plan, botScript: ActionKind[], opts: { heroClock?: boolean; level?: Partial<Record<Street, number>> } = {}) {
  const tape = new PriceTape();
  let price = OPEN;
  const feed = setInterval(() => tape.push(Date.now(), price), 50);
  for (let i = 40; i > 0; i--) tape.push(Date.now() - i * 100, OPEN);
  const engine = new MockEngine({
    tape,
    seats: 2,
    script: [{ cards: { [HERO]: [3, 1], [BOT]: [-3, 1] }, button: BOT }],
    botScript: { [BOT]: botScript },
    firstHandDelayMs: 100,
    noHeroClock: !opts.heroClock,
    oneHand: true,
    rand: () => 0.5,
  });
  engine.start();
  const views: TableView[] = [];
  const left: Partial<Record<Street, Step[]>> = Object.fromEntries(Object.entries(plan).map(([k, x]) => [k, Array.isArray(x) ? [...x] : [x]]));
  let lastTurn = "";
  for (let t = 0; t < 800 && !engine.getView().result; t++) {
    await vi.advanceTimersByTimeAsync(100);
    const v = engine.getView();
    views.push(v);
    // P1, P2 and P3 are caught in the window before the flop, turn and river betting
    const at: Street = v.stage === "window" && v.window ? ({ p0: "flop", p1: "flop", p2: "turn", p3: "river" } as const)[v.window.key] : v.street;
    price = Math.round(OPEN * (1 + (opts.level?.[at] ?? 0) / 100));
    // one step per turn to act: a turn is the deadline the engine set for it
    const turn = `${v.street}:${v.actionDeadline ?? v.seats[HERO]?.last?.kind}:${v.pot}`;
    if (v.actor !== HERO || !v.heroLegal || turn === lastTurn) continue;
    lastTurn = turn;
    const step = left[v.street]?.shift() ?? { act: v.heroLegal.check ? "check" : "call" };
    if (step.cashOut) engine.setCashOut(true);
    if (step.cashOut === "then-off") engine.setCashOut(false);
    if (step.act !== "wait") void engine.act(step.act).catch(() => {});
  }
  clearInterval(feed);
  const end = engine.getView();
  engine.destroy();
  return { end, views };
}

describe("Cash Out on the practice table", () => {
  beforeEach(() => vi.useFakeTimers({ now: 1_000_000_000_000 }));
  afterEach(() => vi.useRealTimers());

  it("a lock goes with the turn action; the score runs to TURN and shows at showdown", async () => {
    const { end, views } = await play({ turn: { cashOut: true, act: "check" } }, ["call", "check", "check", "check"], { level: { turn: 0.1, river: -0.05 } });
    // armed on the turn, locked only after the action was applied
    const armed = views.find((v) => v.heroCashOut?.armed);
    expect(armed?.heroCashOut?.locked).toBeNull();
    expect(armed?.street).toBe("turn");
    const locked = views.find((v) => v.heroCashOut?.locked);
    expect(locked?.heroCashOut?.locked?.street).toBe("turn");
    expect(locked?.heroCashOut?.locked?.price).toBe(locked?.prices.p2?.price);
    // CLOSE fell below OPEN, but the lock held a winning score: LONG 4× beats SHORT 2×
    expect(end.prices.p3!.price).toBeLessThan(end.prices.p0!.price);
    expect(end.result?.winners).toEqual([HERO]);
    expect(end.seats[HERO]!.cashedOut).toBe("turn");
    expect(end.seats[HERO]!.scorePct).toBeCloseTo((4 * (end.prices.p2!.price - OPEN) * 100) / OPEN);
    expect(end.seats[BOT]!.cashedOut).toBeNull();
  });

  it("nothing about a lock shows on any seat before the showdown", async () => {
    const { views } = await play({ flop: { cashOut: true, act: "check" } }, ["call", "check", "check", "check"], { level: { flop: 0.2 } });
    for (const v of views.filter((x) => !x.result)) for (const s of v.seats) expect(s?.cashedOut ?? null).toBeNull();
  });

  it("the switch turned off again holds, and it resets on the next street", async () => {
    const off = await play({ turn: { cashOut: "then-off", act: "check" } }, ["call", "check", "check", "check"], { level: { turn: 0.1 } });
    expect(off.views.some((v) => v.heroCashOut?.locked)).toBe(false);
    expect(off.end.seats[HERO]!.cashedOut).toBeNull();
    const flop = await play({ flop: { cashOut: true, act: "check" } }, ["call", "check", "check", "check"], { level: { flop: 0.1 } });
    const turn = flop.views.find((v) => v.street === "turn" && v.stage === "betting");
    expect(turn?.heroCashOut?.armed).toBe(false);
    expect(turn?.heroCashOut?.locked?.street).toBe("flop");
    expect(flop.end.seats[HERO]!.cashedOut).toBe("flop");
  });

  it("the clock's action holds, even with the switch on", async () => {
    const { end, views } = await play({ turn: { cashOut: true, act: "wait" } }, ["call", "check", "check", "check"], { heroClock: true, level: { turn: 0.1 } });
    expect(views.some((v) => v.heroCashOut?.armed)).toBe(true);
    expect(views.some((v) => v.heroCashOut?.locked)).toBe(false);
    expect(end.seats[HERO]!.cashedOut).toBeNull();
  });

  it("a fold win never shows the lock", async () => {
    // locked on the flop, then the bot bets the turn and the hero folds
    const { end, views } = await play({ flop: { cashOut: true, act: "check" }, turn: [{ act: "check" }, { act: "fold" }] }, ["call", "check", "bet"], { level: { flop: 0.1 } });
    const facing = views.find((v) => v.street === "turn" && v.actor === HERO && v.heroLegal?.call != null);
    expect(facing?.heroCashOut?.locked?.street).toBe("flop");
    expect(end.stage).toBe("foldWin");
    expect(end.result?.winners).toEqual([BOT]);
    for (const s of end.seats) expect(s?.cashedOut ?? null).toBeNull();
    expect(end.heroCashOut ?? null).toBeNull();
  });
});
