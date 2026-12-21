import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PriceTape } from "@/game/priceTape";
import { MockEngine } from "./engine";
import type { ActionKind } from "@/game/types";

/** Small seeded generator (mulberry32), so every run plays the same hands. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Soak the dev engine with fake timers, a fixed clock and a seeded price feed: hands must
// keep finishing, chips must be conserved, and no stack may go negative. Nothing here reads
// the real clock or Math.random, so a run is the same every time.
describe("MockEngine soak", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000_000_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  for (const seats of [2, 3, 4]) {
    it(`plays 150 hands at ${seats} seats without losing chips or stalling`, async () => {
      const rand = seeded(seats * 7919);
      const feedRand = seeded(seats * 104729);
      const tape = new PriceTape();
      let price = 15_000_000_000;
      const feed = setInterval(() => {
        price = Math.round(price * (1 + (feedRand() - 0.5) * 0.0004));
        tape.push(Date.now(), price);
      }, 50);
      const engine = new MockEngine({ tape, seats, firstHandDelayMs: 100, rand });
      const total = seats * 30_000_000;
      let lastHand = 0;
      let settledHands = 0;
      let prevStage = "";
      let topUps = 0;
      let lastStacks: number[] = [];

      engine.subscribe(() => {
        const v = engine.getView();
        if (v.stage !== prevStage && (v.stage === "showdown" || v.stage === "foldWin" || v.stage === "void")) {
          settledHands++;
          const stacks = v.seats.map((s) => s!.stack);
          for (const s of stacks) expect(s).toBeGreaterThanOrEqual(0);
          // After settlement every chip is back in a stack, minus rake taken so far.
          lastStacks = stacks;
        }
        prevStage = v.stage;
        if (v.handNumber !== lastHand) lastHand = v.handNumber;
        // Hero plays randomly but legally.
        if (v.heroLegal && v.actor === v.heroSeat) {
          const l = v.heroLegal;
          const opts: ActionKind[] = ["fold"];
          if (l.check) opts.push("check", "check");
          if (l.call !== null) opts.push("call", "call");
          if (l.bet !== null) opts.push("bet");
          if (l.raise !== null) opts.push("raise");
          const pick = opts[Math.floor(rand() * opts.length)];
          if (rand() < 0.97) engine.act(pick).catch(() => {});
        }
      });

      // Track rake and top-ups through settlements by wrapping the view.
      let rakeTotal = 0;
      let lastCounted = -1;
      engine.subscribe(() => {
        const v = engine.getView();
        if (v.result && v.handNumber !== lastCounted) {
          lastCounted = v.handNumber;
          rakeTotal += v.result.rake;
        }
      });
      let prevSum = total;
      engine.subscribe(() => {
        const v = engine.getView();
        if (v.stage === "dealing") {
          // Stacks below the minimum are topped up to 30 before the deal (practice rule).
          const sum = v.seats.reduce((a, s) => a + s!.stack + s!.bet, 0);
          if (sum > prevSum) topUps += sum - prevSum;
        }
        if (v.result) prevSum = v.seats.reduce((a, s) => a + s!.stack, 0);
      });

      engine.start();
      for (let i = 0; i < 20000 && settledHands < 150; i++) await vi.advanceTimersByTimeAsync(1000);
      clearInterval(feed);
      engine.destroy();

      expect(settledHands).toBeGreaterThanOrEqual(150);
      const sum = lastStacks.reduce((a, b) => a + b, 0);
      expect(sum + rakeTotal).toBe(total + topUps);
    }, 60_000);
  }
});
