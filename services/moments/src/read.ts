// From the program's public `Hand.lastResult` to the rules' `PublicHand`. Only the public
// fields: cards are kept only for seats the program marks as revealed (the program already
// leaves the others blank; this keeps that true even if it did not).
import type { LastResult } from "@bluffex/protocol";
import type { PublicHand } from "@/game/moments";

export function publicHand(table: bigint | string, r: LastResult): PublicHand {
  return {
    table: table.toString(),
    handNumber: r.handNumber,
    end: r.end,
    dealtIn: r.dealtIn,
    winners: r.winners,
    revealed: r.revealed,
    players: r.players.map((p, i) => ((r.dealtIn >> i) & 1 ? p.toBase58() : "")),
    cards: r.cards.map((c, i) => ((r.revealed >> i) & 1 ? [c[0], c[1]] : [0, 0])),
    prices: r.prices.map((p) => BigInt(p)),
    // Cash Out: the program writes a lock only for revealed seats; keep that true here too.
    locks: r.locks.map((l, i) => ((r.revealed >> i) & 1 ? l : 0)),
  };
}
