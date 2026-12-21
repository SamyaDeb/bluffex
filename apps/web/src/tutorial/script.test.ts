import { afterEach, describe, expect, it, vi } from "vitest";
import { PriceTape } from "@/game/priceTape";
import { MockEngine } from "@/mock/engine";
import { BOT, HERO, levelFor, STEP_TEXT, STEPS, tutorialEngineOptions, TutorialFeed, tutorialStep } from "./script";

afterEach(() => vi.useRealTimers());

/** Plays the tutorial the way the page does: Next on bubbles that wait, the one allowed action on your turn. */
async function play(opts: { readMs: number }) {
  vi.useFakeTimers();
  const tape = new PriceTape(), feed = new TutorialFeed(tape), engine = new MockEngine(tutorialEngineOptions(tape));
  feed.backfill();
  feed.start();
  engine.holdBots(true);
  engine.start();
  const seen: number[] = [];
  const acts: string[] = [];
  let acked = 0, botRaiseAtPct: number | null = null;
  for (let t = 0; t < 600 && !engine.getView().result; t++) {
    await vi.advanceTimersByTimeAsync(250);
    const v = engine.getView();
    feed.setLevel(levelFor(v));
    const st = tutorialStep(v, acked);
    if (seen[seen.length - 1] !== st.n) seen.push(st.n);
    const bot = v.seats[BOT];
    if (bot?.last?.kind === "raise" && botRaiseAtPct === null && v.prices.p0 && v.prices.p1) botRaiseAtPct = (v.prices.p1.price - v.prices.p0.price) / v.prices.p0.price;
    if (st.next && st.n < STEPS) {
      await vi.advanceTimersByTimeAsync(opts.readMs); // the player reads
      acked += 1;
      if (acked >= 2) engine.holdBots(false);
    } else if (st.target === "cashout") {
      acts.push("cash out");
      engine.setCashOut(true); // the switch: nothing happens until the next action
      await vi.advanceTimersByTimeAsync(400);
    } else if (st.only && v.actor === HERO && v.heroLegal) {
      acts.push(st.only);
      void engine.act(st.only).catch(() => {});
      await vi.advanceTimersByTimeAsync(400);
    }
  }
  const v = engine.getView();
  seen.push(tutorialStep(v, acked).n);
  engine.destroy();
  feed.stop();
  return { v, seen: seen.filter((n, i) => n !== seen[i - 1]), acts, botRaiseAtPct };
}

describe("tutorial hand", () => {
  it("always teaches the same lessons and ends in a win at showdown", async () => {
    const { v, seen, acts, botRaiseAtPct } = await play({ readMs: 1500 });
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(acts).toEqual(["raise", "bet", "call", "cash out", "check", "check"]);
    expect(v.seats[HERO]!.cashedOut).toBe("turn"); // revealed at showdown, so the lock shows
    expect(v.seats[HERO]!.scorePct).toBeCloseTo((4 * (v.prices.p2!.price - v.prices.p0!.price) * 100) / v.prices.p0!.price);
    expect(v.stage).toBe("showdown");
    expect(v.result?.winners).toEqual([HERO]);
    expect(v.prices.p3!.price).toBeGreaterThan(v.prices.p0!.price);
    expect(botRaiseAtPct).toBeGreaterThan(0); // the bot (SHORT) raised with the flop above OPEN
    expect(v.seats[HERO]!.net).toBeGreaterThan(0);
  });
  it("waits for a slow reader: no clock on you, and the bot waits while you read", async () => {
    const { v, seen } = await play({ readMs: 60_000 });
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(v.result?.winners).toEqual([HERO]);
    expect(v.seats[HERO]!.last?.kind).not.toBe("timeout-fold");
  });
  it("uses doc 12's six steps plus Cash Out in plain words, with no chain words", () => {
    expect(Object.keys(STEP_TEXT)).toHaveLength(7);
    for (const t of Object.values(STEP_TEXT)) expect(t).not.toMatch(/\b(PER|VRF|commit|rollup|wallet)\b/i);
  });
});
