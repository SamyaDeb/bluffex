// Price ticks for the board. A live MagicBlock feed adapter and the simulated feed
// both push into a PriceTape; the chart and the dev engine read from it.

export interface Tick {
  t: number; // ms
  price: number; // integer, exponent −8
}

export class PriceTape {
  private ticks: Tick[] = [];
  private listeners = new Set<() => void>();
  constructor(private maxAgeMs = 180_000) {}

  push(t: number, price: number) {
    const last = this.ticks[this.ticks.length - 1];
    if (last && t < last.t) return;
    this.ticks.push({ t, price });
    const cutoff = t - this.maxAgeMs;
    let drop = 0;
    while (drop < this.ticks.length && this.ticks[drop].t < cutoff) drop++;
    if (drop > 64) this.ticks.splice(0, drop);
    this.listeners.forEach((l) => l());
  }

  all(): readonly Tick[] {
    return this.ticks;
  }

  last(): Tick | null {
    return this.ticks[this.ticks.length - 1] ?? null;
  }

  /** Latest tick at or before t. */
  at(t: number): Tick | null {
    let lo = 0;
    let hi = this.ticks.length - 1;
    let ans: Tick | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.ticks[mid].t <= t) {
        ans = this.ticks[mid];
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return ans;
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

/**
 * Random-walk SOL price at ~20 Hz. Volatility is a little above real SOL so a
 * 15-second hand visibly moves. Always labelled "Simulated price" in the UI.
 */
export class SimulatedFeed {
  private timer: ReturnType<typeof setInterval> | null = null;
  private price: number;
  private drift = 0;
  constructor(
    private tape: PriceTape,
    start = 15_000_000_000,
    private sigmaPerTick = 0.000045,
  ) {
    this.price = start;
  }

  /** Pre-fill history so the chart is never empty. */
  backfill(seconds: number, now = Date.now()) {
    const steps = seconds * 20;
    const pts: number[] = [];
    let p = this.price;
    for (let i = 0; i < steps; i++) {
      pts.push(p);
      p = this.step(p);
    }
    pts.reverse();
    pts.forEach((v, i) => this.tape.push(now - (steps - i) * 50, Math.round(v)));
  }

  private step(p: number) {
    // Mean-reverting drift gives short trends rather than pure noise.
    this.drift = this.drift * 0.985 + (Math.random() - 0.5) * this.sigmaPerTick * 0.35;
    const shock = (Math.random() + Math.random() + Math.random() - 1.5) * this.sigmaPerTick * 1.4;
    return p * (1 + this.drift + shock);
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.price = this.step(this.price);
      this.tape.push(Date.now(), Math.round(this.price));
    }, 50);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/** Deterministic path through anchor prices, for static design frames. */
export function scriptedTape(anchors: { t: number; price: number }[], seed = 7): PriceTape {
  const tape = new PriceTape(Infinity);
  let s = seed;
  const rand = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    const steps = Math.max(1, Math.round((b.t - a.t) / 50));
    let noise = 0;
    for (let k = 0; k < steps; k++) {
      const f = k / steps;
      noise = noise * 0.9 + (rand() - 0.5) * a.price * 0.00006;
      // Brownian-bridge-ish: noise fades at the anchors.
      const env = Math.sin(Math.PI * f);
      tape.push(a.t + k * 50, Math.round(a.price + (b.price - a.price) * f + noise * env * 3));
    }
  }
  const last = anchors[anchors.length - 1];
  tape.push(last.t, last.price);
  return tape;
}
