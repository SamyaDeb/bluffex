// The progress service's public leaderboard (services/progress): XP from settled hands,
// people only. Nothing is sent to it but GET requests; the board marks "You" by comparing
// public wallet addresses here, in the browser.
import { settings } from "./config";
import { keystore } from "./live";

export interface BoardRow {
  wallet: string;
  xp: number;
  hands: number;
  wins: number;
  level: number;
  rank: string;
  place: number;
}

export const progressConfigured = () => !!settings.progressUrl;

export async function fetchBoard(): Promise<BoardRow[]> {
  const r = await fetch(`${settings.progressUrl.replace(/\/$/, "")}/leaderboard`, { cache: "no-store" });
  if (!r.ok) throw new Error(`progress service answered ${r.status}`);
  return ((await r.json()) as { players: BoardRow[] }).players;
}

/** This browser's wallet address, if it has one. Never makes a wallet. */
export async function myWallet(): Promise<string | null> {
  const k = keystore();
  return (await k.hasWallet()) ? (await k.wallet()).publicKey.toBase58() : null;
}
