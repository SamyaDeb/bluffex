// Moment cards (Play the Market, Phase C): cosmetic Metaplex Core assets on base-layer devnet.
// The moments service (services/moments) finds moments in public settled hands and mints a
// card when the seat's wallet signs a claim. This browser signs with the wallet it holds
// (the seat's wallet, which the program records in `Hand.lastResult`; a session key cannot
// claim). The Collection is read from the chain, never from the service, and only cards whose
// update authority is the moments operator count.
import { ed25519 } from "@noble/curves/ed25519.js";
import type { Keypair } from "@solana/web3.js";
import type { MomentId } from "@/game/moments";
import { settings } from "./config";

export interface EarnedItem {
  moment: MomentId;
  name: string;
  about: string;
  table: string;
  hand: string;
  points: number | null;
  moveBps: number | null;
  minted: { asset: string; signature: string | null } | null;
  message: string | null;
}
export interface Card {
  asset: string;
  name: string;
  moment: string;
  table: string;
  hand: string;
  points: string;
}

export const momentsConfigured = () => !!settings.momentsUrl;
const url = (path: string) => `${settings.momentsUrl.replace(/\/$/, "")}${path}`;

async function post<T>(path: string, body: object): Promise<T> {
  const r = await fetch(url(path), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `the moments service answered ${r.status}`);
  return j as T;
}

export async function fetchEarned(wallet: string): Promise<EarnedItem[]> {
  return (await post<{ moments: EarnedItem[] }>("/moments", { wallet })).moments;
}

/** Signs the service's own claim text with the wallet and asks for the card. */
export async function claimCard(wallet: Keypair, item: EarnedItem): Promise<{ asset: string; signature: string | null; already: boolean }> {
  if (!item.message) throw new Error("already claimed");
  const sig = ed25519.sign(new TextEncoder().encode(item.message), wallet.secretKey.slice(0, 32));
  let b64 = "";
  for (const x of sig) b64 += String.fromCharCode(x);
  return post("/claim", { wallet: wallet.publicKey.toBase58(), moment: item.moment, signature: btoa(b64) });
}

/** The wallet's Bluffex cards, read from the chain (mpl-core 1.10.0, umi 1.6.0). */
export async function readCollection(owner: string): Promise<Card[]> {
  const [{ fetchAssetsByOwner, mplCore }, { publicKey }, { createUmi }] = await Promise.all([
    import("@metaplex-foundation/mpl-core"),
    import("@metaplex-foundation/umi"),
    import("@metaplex-foundation/umi-bundle-defaults"),
  ]);
  const umi = createUmi(settings.baseRpc, { commitment: "confirmed" }).use(mplCore());
  const assets = await fetchAssetsByOwner(umi, publicKey(owner), { skipDerivePlugins: true });
  return assets
    .filter((a) => settings.momentsAuthority && a.updateAuthority.type === "Address" && a.updateAuthority.address?.toString() === settings.momentsAuthority)
    .map((a) => {
      const attr = Object.fromEntries((a.attributes?.attributeList ?? []).map((x) => [x.key, x.value]));
      return { asset: a.publicKey.toString(), name: a.name, moment: attr.moment ?? "", table: attr.table ?? "", hand: attr.hand ?? "", points: attr.points ?? "" };
    })
    .sort((x, y) => Number(y.hand) - Number(x.hand));
}

/** Waits until the card is readable on chain: a card is shown as minted only once it is. */
export async function waitForCard(owner: string, asset: string, tries = 20, everyMs = 1500): Promise<Card | null> {
  for (let i = 0; i < tries; i++) {
    const found = (await readCollection(owner).catch(() => [])).find((c) => c.asset === asset);
    if (found) return found;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return null;
}
