// What a bot does (doc 04). Ported from apps/web/src/mock/bots.ts. It knows its own two
// cards, the public hand and the live price, and nothing else.
import type { ActionKind, LegalActions } from "@bluffex/protocol";

/** `locked`: the price the bot cashed out at (doc 02, "Cash Out"), if it did; its score is
 *  fixed there. `street`: 0 pre-flop .. 3 river. */
export interface View { cards: readonly number[]; legal: LegalActions; p0: bigint; live: bigint | null; bluffed: boolean; random?: () => number; locked?: bigint | null; street?: number }
export interface Choice { action: ActionKind; bluff: boolean }

/** Cash Out policy, from the bot's own cards and public prices only.
 *  - Flop: lock only a large lead (at least FLOP_LEAD points), most of the time.
 *  - Turn: lock any positive score about 60% of the time.
 *  A bot that locked at the flop is fixed there whatever it sends at the turn. */
export const FLOP_LEAD_POINTS = 8;
export const FLOP_LOCK_RATE = 0.75;
export const TURN_LOCK_RATE = 0.6;
export interface LockView { cards: readonly number[]; street: number; p0: bigint; price: bigint; random?: () => number }
/** Points of the score at `price`: net × (price − P0) / P0 × 10,000. */
export function points(cards: readonly number[], p0: bigint, price: bigint): number {
  if (p0 <= 0n || price <= 0n) return 0;
  return (cards.reduce((a, b) => a + b, 0) * Number(price - p0) * 10_000) / Number(p0);
}
export function lockChoice(v: LockView): 0 | 1 {
  const random = v.random ?? Math.random, pts = points(v.cards, v.p0, v.price);
  if (v.street === 1) return pts >= FLOP_LEAD_POINTS && random() < FLOP_LOCK_RATE ? 1 : 0;
  if (v.street === 2) return pts > 0 && random() < TURN_LOCK_RATE ? 1 : 0;
  return 0;
}

export function decide(v: View): Choice {
  const { legal } = v, random = v.random ?? Math.random, net = v.cards.reduce((a, b) => a + b, 0);
  // A locked bot knows its score exactly: the meter stops at the lock price.
  const at = v.locked ?? v.live;
  const meter = v.p0 > 0n && at !== null && at !== undefined ? (net * Number(at - v.p0)) / Number(v.p0) : null;
  // The bluff layer: having banked a winning score, it raises the river into anyone.
  if (v.locked && meter !== null && meter > 0 && v.street === 3 && (legal.raise !== null || legal.bet !== null) && random() < 0.85)
    return { action: legal.raise !== null ? "raise" : "bet", bluff: false };
  const strong = Math.abs(net) >= 6 || (meter !== null && meter > 0.0004);
  const weak = meter !== null ? meter < -0.0002 || (Math.abs(net) <= 1 && meter <= 0) : Math.abs(net) <= 1;
  const passive = (): ActionKind => (legal.check ? "check" : legal.call !== null ? "call" : "fold");

  if (strong) return { action: legal.raise !== null ? "raise" : legal.bet !== null ? "bet" : passive(), bluff: false };
  if (weak) {
    if (!v.bluffed && (legal.bet !== null || legal.raise !== null) && random() < 0.1) return { action: legal.bet !== null ? "bet" : "raise", bluff: true };
    return { action: legal.check ? "check" : "fold", bluff: false };
  }
  if (legal.bet !== null && random() < 0.2) return { action: "bet", bluff: false };
  return { action: passive(), bluff: false };
}
