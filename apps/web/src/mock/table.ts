// Dev-only table state for the mock engine and the design frames. `viewFor` is the
// privacy boundary: it gives a viewer only public state plus their own cards,
// as the PER permissions would.
import { activeSeats, earliestLock, endPrice, legalActions, pot, type HandState, type Settlement } from "./rules";
import { lockStreet } from "@/game/cashout";
import { handValue } from "@/game/table";
import type { Card, CapturedPrice, HeroCashOut, PriceKey, ResultView, SeatView, Street, TableStage, TableView, WindowView } from "@/game/types";

export interface SeatInfo {
  seat: number;
  name: string;
  isBot: boolean;
  stack: number; // stack before this hand's commitments
  sittingOut: boolean;
  timeouts: number;
}

export interface TableState {
  id: string;
  maxSeats: number;
  seats: (SeatInfo | null)[];
  button: number;
  handNumber: number;
  stage: TableStage;
  hand: HandState | null;
  cards: Record<number, [Card, Card]>;
  priceTimes: Record<PriceKey, number | null>;
  actionDeadline: number | null;
  window: WindowView | null;
  settlement: Settlement | null;
  uncalled: { seat: number; amount: number } | null;
  nextHandAt: number | null;
  boardSource: TableView["boardSource"];
  /** Cash Out: each seat's latest choice on the flop and the turn, as applied (doc 02). */
  choices: Record<number, [boolean, boolean]>;
  /** The street the hero asked to lock on with their next action, if any. */
  armed: Street | null;
}

export function emptyTable(id: string, maxSeats: number, boardSource: TableView["boardSource"]): TableState {
  return {
    id,
    maxSeats,
    seats: Array.from({ length: maxSeats }, () => null),
    button: 0,
    handNumber: 0,
    stage: "waiting",
    hand: null,
    cards: {},
    priceTimes: { p0: null, p1: null, p2: null, p3: null },
    actionDeadline: null,
    window: null,
    settlement: null,
    uncalled: null,
    nextHandAt: null,
    boardSource,
    choices: {},
    armed: null,
  };
}

/** The hero's own Cash Out, from their applied choices; null if they are not in the hand. */
function heroCashOut(t: TableState, viewer: number | null): HeroCashOut | null {
  const h = t.hand;
  if (viewer === null || !h || !h.players[viewer] || h.players[viewer].folded || t.settlement) return null;
  const lock = earliestLock(t.choices[viewer] ?? [false, false]);
  const street = t.stage === "betting" && (h.street === "flop" || h.street === "turn") ? h.street : null;
  const price = street === "flop" ? h.prices.p1 : street === "turn" ? h.prices.p2 : null;
  const lockedAt = lock === 1 ? h.prices.p1 : lock === 2 ? h.prices.p2 : null;
  return { street, price, armed: street !== null && t.armed === street, locked: lock && lockedAt !== null ? { street: lock === 1 ? "flop" : "turn", price: lockedAt } : null };
}

function resultView(t: TableState): ResultView | null {
  const s = t.settlement;
  if (!s) return null;
  const kind = s.end === "showdown" && s.winners.length > 1 ? "split" : s.end;
  return {
    kind,
    winners: s.winners,
    payouts: s.payouts,
    refunds: s.refunds,
    rake: s.rake,
    pot: s.pot,
    uncalled: t.uncalled,
  };
}

export function viewFor(t: TableState, viewer: number | null): TableView {
  const h = t.hand;
  const s = t.settlement;
  const prices = {} as Record<PriceKey, CapturedPrice | null>;
  for (const k of ["p0", "p1", "p2", "p3"] as PriceKey[]) {
    const p = h?.prices[k] ?? null;
    prices[k] = p === null ? null : { price: p, at: t.priceTimes[k] ?? 0 };
  }
  const p0 = h?.prices.p0 ?? null;
  const p3 = h?.prices.p3 ?? null;

  const seats: (SeatView | null)[] = t.seats.map((info) => {
    if (!info) return null;
    const ps = h?.players[info.seat];
    const inHand = !!ps;
    const revealed = s && s.revealedSeats.includes(info.seat) ? t.cards[info.seat] : null;
    // Only a revealed seat's lock is public; its score runs to the lock price.
    const lock = revealed && s ? (s.locks[info.seat] ?? 0) : 0;
    const end = revealed && h && p3 !== null ? endPrice(h.prices, lock) : null;
    let scorePct: number | null = null;
    if (revealed && p0 !== null && end !== null) scorePct = (handValue(revealed) * (end - p0) * 100) / p0;
    const settled = !!s;
    const payout = s ? (s.payouts[info.seat] ?? 0) + (s.refunds[info.seat] ?? 0) : 0;
    return {
      seat: info.seat,
      name: info.name,
      isBot: info.isBot,
      isHero: info.seat === viewer,
      stack: settled ? info.stack : info.stack - (ps?.committedHand ?? 0),
      status: info.sittingOut ? "sittingOut" : !inHand ? "waiting" : ps!.folded ? "folded" : "active",
      inHand,
      bet: ps && (t.stage === "betting" || t.stage === "dealing") ? ps.committedRound : 0,
      last: ps?.last ?? null,
      isActor: h?.actor === info.seat && t.stage === "betting",
      blind: h && h.street === "preflop" && t.stage !== "window" ? (h.sbSeat === info.seat ? "SB" : h.bbSeat === info.seat ? "BB" : null) : null,
      revealed,
      scorePct,
      isWinner: !!s && s.winners.includes(info.seat),
      payout,
      net: s ? (s.net[info.seat] ?? null) : null,
      cashedOut: lockStreet(lock),
    };
  });

  const total = h ? pot(h) : 0;
  const roundBets = h ? h.seats.reduce((a, x) => a + h.players[x].committedRound, 0) : 0;
  const heroIn = viewer !== null && h && h.players[viewer] && !h.players[viewer].folded;

  return {
    id: t.id,
    handNumber: t.handNumber,
    maxSeats: t.maxSeats,
    heroSeat: viewer,
    seats,
    button: t.button,
    stage: t.stage,
    street: h?.street ?? "preflop",
    actor: t.stage === "betting" ? (h?.actor ?? null) : null,
    actionDeadline: t.stage === "betting" ? t.actionDeadline : null,
    window: t.window,
    pot: t.stage === "betting" || t.stage === "dealing" ? total - roundBets : total,
    totalPot: total,
    prices,
    heroCards: viewer !== null && h?.players[viewer] ? (t.cards[viewer] ?? null) : null,
    heroLegal: heroIn && t.stage === "betting" && h ? legalActions(h, viewer!) : null,
    result: resultView(t),
    nextHandAt: t.nextHandAt,
    boardSource: t.boardSource,
    bigBlind: h?.config.bigBlind,
    heroCashOut: heroCashOut(t, viewer),
  };
}

export { activeSeats };
