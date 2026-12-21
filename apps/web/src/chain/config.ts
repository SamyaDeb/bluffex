// Browser settings, from NEXT_PUBLIC_* only (inlined at build time). None of them is a
// secret: the PER login token is never a setting, it is made in the browser at runtime.
import { PROGRAM_ID, SOL_USD_FEED } from "@bluffex/protocol";

const list = (s: string | undefined, fallback: string) => (s || fallback).split(",").map((x) => x.trim()).filter(Boolean);

export const settings = {
  cluster: process.env.NEXT_PUBLIC_CLUSTER || "devnet",
  baseRpc: process.env.NEXT_PUBLIC_SOLANA_RPC || "https://api.devnet.solana.com",
  perRpc: process.env.NEXT_PUBLIC_PER_RPC || "https://devnet-tee.magicblock.app",
  programId: process.env.NEXT_PUBLIC_PROGRAM_ID || PROGRAM_ID.toBase58(),
  mint: process.env.NEXT_PUBLIC_TEST_MINT || "DdoX2X7ac964fkfGFvvRhmLTjXjzbeSfV3VTRkPK8s5e",
  feed: process.env.NEXT_PUBLIC_SOL_USD_FEED || SOL_USD_FEED.toBase58(),
  vrfQueue: process.env.NEXT_PUBLIC_VRF_QUEUE || "5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc",
  /** This web app's own public origin: moment card metadata needs absolute addresses. */
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000",
  // The 127.0.0.1 fallbacks are for local work; a hosted build without these fails
  // (scripts/check-hosting-env.mjs).
  faucetUrl: process.env.NEXT_PUBLIC_FAUCET_URL || "http://127.0.0.1:8787",
  sponsorUrl: process.env.NEXT_PUBLIC_SPONSOR_URL || "http://127.0.0.1:8788",
  healthUrl: process.env.NEXT_PUBLIC_HEALTH_URL || "http://127.0.0.1:8789/health",
  /** services/progress (Phase 10). Empty: the leaderboard shows sample data, labelled so. */
  progressUrl: process.env.NEXT_PUBLIC_PROGRESS_URL || "",
  /** services/moments (Play the Market, Phase C). Empty: no claims; the Collection still reads the chain. */
  momentsUrl: process.env.NEXT_PUBLIC_MOMENTS_URL || "",
  /** The moments operator's public address: only cards it minted are shown as Bluffex cards. */
  momentsAuthority: process.env.NEXT_PUBLIC_MOMENTS_AUTHORITY || "",
  /** Tables the operator's bots serve. Play now seats you at the first with room. */
  houseTables: list(process.env.NEXT_PUBLIC_HOUSE_TABLES, "30").map((x) => BigInt(x)),
  /** Session length. The sponsor allows one session per wallet per hour, so a day is far from it (A3). */
  sessionSeconds: Number(process.env.NEXT_PUBLIC_SESSION_SECONDS || 86_400),
};

/** Settings that must match what this build of the client was made for. */
export function settingsProblem(): string | null {
  if (settings.programId !== PROGRAM_ID.toBase58()) return "NEXT_PUBLIC_PROGRAM_ID does not match the program this client was built for";
  if (settings.feed !== SOL_USD_FEED.toBase58()) return "NEXT_PUBLIC_SOL_USD_FEED does not match the program's pinned feed";
  if (settings.cluster !== "devnet") return "only devnet is supported";
  return null;
}
