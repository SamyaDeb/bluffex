// The ranking of the on-chain season. The program only adds up hands and net chips, for
// people, never bots (doc 07, "Season"); the order is worked out here from that public data.
import idl from "../idl/market_holdem.json" with { type: "json" };
import type { Season, SeasonPlayer } from "./accounts.ts";
import { isNobody } from "./util.ts";

/** Hands it takes to be ranked, and not to be replaced when the list is full. */
export const SEASON_MIN_HANDS = Number(idl.constants.find((c) => c.name === "SEASON_MIN_HANDS")?.value ?? 5);

/** Net per hand, compared by cross-multiplying, so nothing is ever divided or rounded.
 *  Equal averages: more hands first, then the address, so the order never jumps about. */
export function compareSeason(a: SeasonPlayer, b: SeasonPlayer): number {
  const left = a.net * BigInt(b.hands), right = b.net * BigInt(a.hands);
  if (left !== right) return left > right ? -1 : 1;
  return b.hands - a.hands || (a.wallet.toBase58() < b.wallet.toBase58() ? -1 : 1);
}

export interface SeasonRow extends SeasonPlayer { place: number | null }
/** Ranked people first, then those still short of the minimum, with no place. */
export function rankSeason(s: Season): SeasonRow[] {
  const people = s.players.filter((p) => !isNobody(p.wallet) && p.hands > 0);
  const ranked = people.filter((p) => p.hands >= SEASON_MIN_HANDS).sort(compareSeason);
  const waiting = people.filter((p) => p.hands < SEASON_MIN_HANDS).sort((a, b) => b.hands - a.hands || compareSeason(a, b));
  return [...ranked.map((p, i) => ({ ...p, place: i + 1 })), ...waiting.map((p) => ({ ...p, place: null }))];
}
/** Net per hand in base units, rounded towards zero. For display only. */
export const netPerHand = (p: SeasonPlayer) => (p.hands ? p.net / BigInt(p.hands) : 0n);
