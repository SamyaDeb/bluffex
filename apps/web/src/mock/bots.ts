// Rule-based bots (doc 04). A bot sees only its own cards, the public hand state
// and the live price, never another seat's cards.
import { handValue } from "@/game/table";
import type { ActionKind, Card, LegalActions } from "@/game/types";

export interface BotInput {
  cards: [Card, Card];
  legal: LegalActions;
  p0: number | null;
  livePrice: number | null;
  bluffedThisHand: boolean;
  rand?: () => number;
  /** Cash Out (doc 02): the price this bot locked at, if it did. Its score is fixed there. */
  lockedPrice?: number | null;
  /** 0 pre-flop .. 3 river. */
  street?: number;
}

/** Cash Out policy, from the bot's own cards and public prices only (same as
 *  services/relayer/src/strategy.ts `lockChoice`): at the flop lock only a large lead, at
 *  the turn lock any positive score about 60% of the time. */
export const FLOP_LEAD_POINTS = 8;
export const FLOP_LOCK_RATE = 0.75;
export const TURN_LOCK_RATE = 0.6;
export function botLock(input: { cards: [Card, Card]; street: number; p0: number | null; price: number | null; rand?: () => number }): boolean {
  const rand = input.rand ?? Math.random;
  if (input.p0 === null || input.price === null || input.p0 <= 0 || input.price <= 0) return false;
  const pts = (handValue(input.cards) * (input.price - input.p0) * 10_000) / input.p0;
  if (input.street === 1) return pts >= FLOP_LEAD_POINTS && rand() < FLOP_LOCK_RATE;
  if (input.street === 2) return pts > 0 && rand() < TURN_LOCK_RATE;
  return false;
}

export interface BotDecision {
  action: ActionKind;
  bluff: boolean;
}

export function botDecide(input: BotInput): BotDecision {
  const rand = input.rand ?? Math.random;
  const net = handValue(input.cards);
  const { legal } = input;
  // A locked bot knows its score exactly: the meter stops at the lock price.
  const at = input.lockedPrice ?? input.livePrice;
  const meter = input.p0 !== null && at !== null && at !== undefined ? (net * (at - input.p0)) / input.p0 : null;
  // The bluff layer: having banked a winning score, it raises the river into anyone.
  if (input.lockedPrice && meter !== null && meter > 0 && input.street === 3 && (legal.raise !== null || legal.bet !== null) && rand() < 0.85)
    return { action: legal.raise !== null ? "raise" : "bet", bluff: false };

  const strong = Math.abs(net) >= 6 || (meter !== null && meter > 0.0004);
  const weak = meter !== null ? meter < -0.0002 || (Math.abs(net) <= 1 && meter <= 0) : Math.abs(net) <= 1;

  const aggressive = (): ActionKind =>
    legal.raise !== null ? "raise" : legal.bet !== null ? "bet" : legal.call !== null ? "call" : "check";
  const passive = (): ActionKind => (legal.check ? "check" : legal.call !== null ? "call" : "fold");

  if (strong) return { action: aggressive(), bluff: false };

  if (weak) {
    if (!input.bluffedThisHand && rand() < 0.1 && (legal.bet !== null || legal.raise !== null)) {
      return { action: legal.bet !== null ? "bet" : "raise", bluff: true };
    }
    return { action: legal.check ? "check" : "fold", bluff: false };
  }

  // Medium: call, sometimes take a stab when checked to.
  if (legal.bet !== null && rand() < 0.2) return { action: "bet", bluff: false };
  return { action: passive(), bluff: false };
}
