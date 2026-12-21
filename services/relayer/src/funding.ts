// How many new players the payers' SOL still covers. Pure, for the health page and tests.
export interface FundingRules { perPlayer: Record<string, number>; floorLamports: number; lowBelowPlayers: number }
/** `sol` is SOL per payer name. Only names with a known cost per player count. */
export function funding(sol: Record<string, number>, r: FundingRules) {
  const each = Object.entries(sol).flatMap(([name, v]) => (r.perPlayer[name] ? [Math.max(0, Math.floor((Math.round(v * 1e9) - r.floorLamports) / r.perPlayer[name]))] : []));
  const players = each.length ? Math.min(...each) : null;
  return { new_players_covered: players, sol_status: players === null ? "not watched" : players < r.lowBelowPlayers ? "low" : "ok", low_below_players: r.lowBelowPlayers };
}
