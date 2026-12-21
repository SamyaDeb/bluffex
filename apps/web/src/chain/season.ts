// The on-chain season (doc 07, "Season"), read from the PER with no login. The program keeps
// hands and net chips; the order is worked out from them in packages/protocol.
import { decode, HAS_SEASON, rankSeason, seasonKey, type SeasonRow } from "@bluffex/protocol";
import { publicPer } from "./account";
import { settings } from "./config";
import { perExplorerAddress } from "./explorer";

export interface SeasonView { rows: SeasonRow[]; turnedAway: number }

/** Null if this program has no season, or it does not exist on this cluster yet. */
export async function readSeason(): Promise<SeasonView | null> {
  if (!HAS_SEASON) return null;
  const a = await (await publicPer()).account(seasonKey);
  if (!a || !a.data.length) return null;
  const s = decode("Season", a.data);
  return { rows: rankSeason(s), turnedAway: s.turnedAway };
}
export const seasonLink = () => perExplorerAddress(seasonKey.toBase58(), settings.perRpc);
