// Display helpers shared by the table UI and the dev mock. Pure functions only.
import type { Card } from "./types";

/** Seats clockwise starting with the one after `from`. */
export function clockwiseFrom(seats: number[], from: number): number[] {
  const sorted = [...seats].sort((a, b) => a - b);
  const after = sorted.filter((s) => s > from);
  const before = sorted.filter((s) => s <= from);
  return [...after, ...before];
}

/** Net position of a hand: the sum of its two cards. */
export function handValue(cards: [Card, Card]): number {
  return cards[0] + cards[1];
}
