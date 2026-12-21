// Presentation queue (B6). The chain moves faster than the animations, so each shown state
// is held for its DWELL (ui/motion.ts). It never runs more than one state behind the chain:
// with two or more waiting it jumps to the newest. And it never stands between the player
// and their own turn: a state in which it is their turn is shown at once.
import { DWELL } from "@/ui/motion";
import type { TableView } from "@/game/types";

const prices = (v: TableView) => Object.values(v.prices).filter(Boolean).length;
const actions = (v: TableView) => v.seats.map((s) => (s?.last ? `${s.last.kind}${s.last.amount}` : "-")).join("|");

/** How long `next` stays on screen once shown, given what was shown before it. */
export function dwellOf(prev: TableView | null, next: TableView): number {
  if (!prev) return 0;
  if (next.result && !prev.result) return next.result.kind === "showdown" || next.result.kind === "split" ? DWELL.showdown : DWELL.settle;
  if (next.handNumber !== prev.handNumber || (next.stage === "betting" && (prev.stage === "waiting" || prev.stage === "dealing"))) return DWELL.deal;
  if (prices(next) > prices(prev)) return DWELL.capture;
  if (next.stage === "window" && prev.stage !== "window") return DWELL.streetEnd;
  if (next.actor !== prev.actor || actions(next) !== actions(prev)) return DWELL.action;
  return 0;
}

export const isHeroTurn = (v: TableView) => v.heroSeat !== null && v.actor === v.heroSeat && v.heroLegal !== null;

interface Clock {
  now(): number;
  later(ms: number, f: () => void): unknown;
  cancel(t: unknown): void;
}
const realClock: Clock = { now: () => Date.now(), later: (ms, f) => setTimeout(f, ms), cancel: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

export class Presenter {
  private shown: TableView | null = null;
  private waiting: TableView[] = [];
  private until = 0;
  private timer: unknown = null;
  private readonly listeners = new Set<() => void>();
  /** States dropped to catch up with the chain; for tests and evidence. */
  skipped = 0;
  constructor(private readonly clock: Clock = realClock) {}

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  get view(): TableView | null {
    return this.shown;
  }
  get behind(): number {
    return this.waiting.length;
  }

  push(v: TableView) {
    if (isHeroTurn(v) || !this.shown) return this.jump(v);
    this.waiting.push(v);
    if (this.waiting.length > 1) {
      this.skipped += this.waiting.length - 1;
      this.waiting = [v]; // more than one behind: skip ahead
    }
    this.pump();
  }
  /** Shows `v` now and forgets anything older. */
  jump(v: TableView) {
    this.skipped += this.waiting.length;
    this.waiting = [];
    this.show(v);
  }
  destroy() {
    if (this.timer) this.clock.cancel(this.timer);
    this.listeners.clear();
  }

  private show(v: TableView) {
    this.until = this.clock.now() + dwellOf(this.shown, v);
    this.shown = v;
    for (const f of this.listeners) f();
    this.pump();
  }
  private pump() {
    if (this.timer || !this.waiting.length) return;
    const wait = this.until - this.clock.now();
    if (wait <= 0) return this.show(this.waiting.shift()!);
    this.timer = this.clock.later(wait, () => {
      this.timer = null;
      this.pump();
    });
  }
}
