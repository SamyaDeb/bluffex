// What the live chart frames. While a hand runs it works like a tap-trading chart: a short
// window that follows the price, with the price axis fitted to the last few seconds only,
// so moves of a fraction of a cent are visible. OPEN may then be off screen; the chart
// pins a tag for it to the top or bottom edge. Once the hand closes, the whole hand is
// shown, OPEN and every capture included.
// Display only: the line, OPEN and the capture dots are drawn at the prices the chain
// reported; only the zoom changes.

/** History shown behind the live price while a hand runs (and before it starts). */
export const LIVE_SPAN_MS = 8_000;
/** Room ahead of the live price, so the head is not pinned to the edge. */
export const LEAD_MS = 2_000;
/** The price axis fits the prices of this many recent ms. */
export const FIT_MS = 5_000;
/** Smallest half-range, as a fraction of the price (about ±0.2 cents at $60). */
export const MIN_HALF_FRACTION = 0.00003;
/** Margin above and below the highest and lowest fitted price. */
export const MARGIN = 1.3;

export interface Tick {
  t: number;
  price: number;
}

/** A price fixed at a moment: OPEN or a capture. */
export interface Mark {
  price: number;
  at: number;
}

export interface ChartFrame {
  /** Time range, ms. */
  tl: number;
  tr: number;
  /** Price range: centre and half-height, in feed units. */
  center: number;
  half: number;
}

export function chartFrame(a: {
  now: number;
  /** End of the drawn line: now while live, the CLOSE time once the hand closed. */
  end: number;
  p0: Mark | null;
  pins: readonly Mark[];
  closeAt: number | null;
  windowEndsAt: number | null;
  ticks: readonly Tick[];
}): ChartFrame {
  const closed = !!a.p0 && a.closeAt !== null && a.end === a.closeAt;
  let tl: number;
  let tr: number;
  let fitFrom: number;
  if (closed) {
    // Closed: the whole hand, OPEN to CLOSE, fitted to all of it.
    tl = a.p0!.at - 2_000;
    tr = a.closeAt! + 2_000;
    fitFrom = tl;
  } else {
    tr = Math.max(a.now + LEAD_MS, (a.windowEndsAt ?? 0) + 1_000);
    tl = Math.min(tr - LIVE_SPAN_MS - LEAD_MS, a.now - LIVE_SPAN_MS);
    fitFrom = a.end - FIT_MS;
  }

  let lo = Infinity;
  let hi = -Infinity;
  const take = (v: number) => {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  };
  for (const t of a.ticks) if (t.t >= fitFrom && t.t <= a.end) take(t.price);
  // The price in force when the fitted span starts.
  for (let i = a.ticks.length - 1; i >= 0; i--) {
    if (a.ticks[i].t < fitFrom) {
      take(a.ticks[i].price);
      break;
    }
  }
  if (closed) {
    take(a.p0!.price);
    for (const p of a.pins) take(p.price);
  }
  if (lo === Infinity) {
    // No price yet: frame OPEN if there is one.
    if (!a.p0) return { tl, tr, center: 0, half: 1 };
    take(a.p0.price);
  }

  const center = (lo + hi) / 2;
  const half = Math.max(((hi - lo) / 2) * MARGIN, Math.abs(center) * MIN_HALF_FRACTION, 1);
  return { tl, tr, center, half };
}

/** Decimals for prices in feed units (1e-8 USD) so that grid steps read apart. */
export function priceDecimals(stepUnits: number): number {
  const usd = stepUnits / 1e8;
  return usd >= 0.01 ? 2 : usd >= 0.001 ? 3 : 4;
}

/**
 * Which way the price crossed OPEN between two feed prices: +1 up through it, −1 down through
 * it, 0 if it did not cross. Touching OPEN is not a cross; leaving it to the other side is.
 * `side` is the last side the price was strictly on (0 before the first such price).
 */
export function crossOpen(side: -1 | 0 | 1, price: number, p0: number): { side: -1 | 0 | 1; crossed: -1 | 0 | 1 } {
  const now: -1 | 0 | 1 = price > p0 ? 1 : price < p0 ? -1 : 0;
  if (now === 0) return { side, crossed: 0 };
  return { side: now, crossed: side !== 0 && now !== side ? now : 0 };
}
