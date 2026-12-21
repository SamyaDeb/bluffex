// Cash Out words and numbers for the screen (doc 02, "Cash Out"). Pure. Only the hero's own
// state goes in (`view.heroCashOut`, the hero's cards), so nothing here can show an opponent's
// choice; a seat's `cashedOut` is public only after that seat revealed at showdown.
import { positionPoints, priceStr } from "./format";
import type { HeroCashOut, SeatView, TableView } from "./types";

const NAME = { flop: "FLOP", turn: "TURN" } as const;

/** The toggle can be used now. */
export const canCashOut = (c: HeroCashOut | null | undefined): c is HeroCashOut & { street: "flop" | "turn" } =>
  !!c && c.street !== null && c.price !== null && (c.locked === null || c.locked.street === c.street);

/** "Lock at TURN price 150.10", and that it goes with the next action on this street. */
export function cashOutLabel(c: HeroCashOut): { title: string; hint: string } {
  const at = c.street ? `${NAME[c.street]} price ${c.price !== null ? priceStr(c.price) : "—"}` : "";
  return {
    title: `Lock at ${at}`,
    hint: c.armed ? "On: goes with your next action this street. Nobody else can see it." : "Off: your next action holds. Turn on to lock with it. Nobody else can see either.",
  };
}

/** Points of the hero's locked score: net × (P_lock − P0) / P0 × 10,000. Null if not locked. */
export function lockedPoints(view: TableView): number | null {
  const lock = view.heroCashOut?.locked, cards = view.heroCards, p0 = view.prices.p0?.price ?? null;
  if (!lock || !cards) return null;
  return positionPoints(cards[0] + cards[1], lock.price, p0);
}

/** "LOCKED +12 pts" on the hero's own panel; null when not locked. */
export function lockedText(view: TableView, pointsStr: (p: number | null) => string): string | null {
  const pts = lockedPoints(view);
  return pts === null ? null : `LOCKED ${pointsStr(pts)}`;
}

/** "cashed out at TURN" for a revealed seat at showdown; null otherwise. */
export function cashedOutTag(seat: SeatView): string | null {
  return seat.revealed && seat.cashedOut ? `cashed out at ${NAME[seat.cashedOut]}` : null;
}

/** Program lock code (0 none, 1 flop, 2 turn) to the view's street name. */
export const lockStreet = (code: number | undefined): "flop" | "turn" | null => (code === 1 ? "flop" : code === 2 ? "turn" : null);
