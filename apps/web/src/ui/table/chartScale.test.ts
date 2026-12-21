import { describe, expect, it } from "vitest";
import { chartFrame, crossOpen, FIT_MS, LEAD_MS, LIVE_SPAN_MS, MIN_HALF_FRACTION, priceDecimals } from "./chartScale";

const P = 57_77000000; // $57.77 in feed units (1e-8 USD)
const flat = (from: number, to: number, price = P) => Array.from({ length: (to - from) / 100 + 1 }, (_, i) => ({ t: from + i * 100, price }));
const live = (now: number, ticks: { t: number; price: number }[], extra: Partial<Parameters<typeof chartFrame>[0]> = {}) =>
  chartFrame({ now, end: now, p0: null, pins: [], closeAt: null, windowEndsAt: null, ticks, ...extra });

describe("chartFrame while live", () => {
  it("follows the price with a short window", () => {
    const now = 100_000;
    const f = live(now, flat(0, now));
    expect(f.tr).toBe(now + LEAD_MS);
    expect(f.tr - f.tl).toBe(LIVE_SPAN_MS + LEAD_MS);
  });

  it("zooms so a tenth of a cent is visible", () => {
    const now = 100_000;
    const ticks = flat(90_000, now).map((t, i) => ({ ...t, price: P + (i % 2) * 100_000 })); // 0.1 cent wiggle
    const f = live(now, ticks);
    expect(f.half).toBeCloseTo(Math.abs(f.center) * MIN_HALF_FRACTION, 0);
    // 0.1 cent fills about a quarter of the box.
    expect(100_000 / (2 * f.half)).toBeGreaterThan(0.25);
  });

  it("fits only the last few seconds, so an old jump does not flatten the line", () => {
    const now = 100_000;
    const ticks = [...flat(90_000, now - FIT_MS - 2_000, P + 5_000_000), ...flat(now - FIT_MS - 1_900, now, P)];
    const f = live(now, ticks);
    expect(f.center + f.half).toBeLessThan(P + 5_000_000); // the 5 cent jump 6 s ago is off the scale
  });

  it("lets OPEN go off screen instead of squashing the live line", () => {
    const now = 100_000;
    const p0 = { price: P - 5_000_000, at: 80_000 }; // 5 cents below
    const f = live(now, flat(80_000, now, P), { p0 });
    expect(f.center - f.half).toBeGreaterThan(p0.price);
  });

  it("fits every recent tick, with a margin", () => {
    const now = 100_000;
    const ticks = flat(90_000, now).map((t, i) => ({ ...t, price: P + Math.round(Math.sin(i / 3) * 1_500_000) }));
    const f = live(now, ticks);
    for (const t of ticks.filter((t) => t.t >= now - FIT_MS)) {
      expect(t.price).toBeGreaterThan(f.center - f.half);
      expect(t.price).toBeLessThan(f.center + f.half);
    }
  });

  it("shows the capture window's end", () => {
    const now = 100_000;
    const f = live(now, flat(0, now), { windowEndsAt: now + 6_000 });
    expect(f.tr).toBeGreaterThan(now + 6_000);
    expect(f.tl).toBeLessThanOrEqual(now - LIVE_SPAN_MS);
  });

  it("frames OPEN when no price has arrived yet", () => {
    const f = live(100_000, [], { p0: { price: P, at: 99_000 } });
    expect(f.center).toBe(P);
  });
});

describe("chartFrame once closed", () => {
  it("shows the whole hand with OPEN and every capture", () => {
    const p0 = { price: P - 4_000_000, at: 10_000 };
    const flop = { price: P + 6_000_000, at: 30_000 };
    const close = { price: P + 3_000_000, at: 70_000 };
    const f = chartFrame({ now: 80_000, end: 70_000, p0, pins: [flop, close], closeAt: 70_000, windowEndsAt: null, ticks: flat(0, 80_000) });
    expect(f.tl).toBeLessThan(p0.at);
    expect(f.tr).toBeGreaterThan(close.at);
    for (const m of [p0, flop, close]) {
      expect(m.price).toBeGreaterThan(f.center - f.half);
      expect(m.price).toBeLessThan(f.center + f.half);
    }
  });
});

describe("priceDecimals", () => {
  it("adds decimals as the grid gets finer", () => {
    expect(priceDecimals(5_000_000)).toBe(2); // 5 cents
    expect(priceDecimals(250_000)).toBe(3); // a quarter cent
    expect(priceDecimals(50_000)).toBe(4);
  });
});

describe("crossOpen", () => {
  it("fires only when the price moves from one side of OPEN to the other", () => {
    let s: -1 | 0 | 1 = 0;
    const seq = [100, 101, 102, 100, 99, 99, 100, 101, 98];
    const fired: number[] = [];
    for (const p of seq) {
      const r = crossOpen(s, p, 100);
      s = r.side;
      fired.push(r.crossed);
    }
    // 100 (on it), 101 first side (no cross), 102, 100 (touch), 99 crossed down, 99, 100 touch, 101 crossed up, 98 crossed down
    expect(fired).toEqual([0, 0, 0, 0, -1, 0, 0, 1, -1]);
  });
});
