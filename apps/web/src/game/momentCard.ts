// The off-chain half of a moment card: the metadata JSON its on-chain `uri` points at, and its
// picture. One per moment, the same for every player: what is personal (table, hand, points)
// lives in the card's on-chain attributes. Served by the web app: /moments/<id>.json and
// /moment-art/<id>.png. The pictures are drawn by tests/web/make-moment-art.ts.
import { cardName, MOMENTS, type MomentId } from "./moments";

export const CARD_NOTE = "Cosmetic card on Solana devnet. Never affects play or odds. Never sold.";
export const momentArt = (m: MomentId) => `/moment-art/${m}.png`;

/** `site` is the web app's own origin: wallets and explorers need absolute addresses. */
export function momentMetadata(m: MomentId, site: string) {
  const origin = site.replace(/\/$/, ""), image = `${origin}${momentArt(m)}`;
  return {
    name: cardName(m),
    description: `${MOMENTS[m].about} Earned at a Bluffex table: poker where the board is the live SOL chart. ${CARD_NOTE}`,
    image,
    external_url: origin,
    attributes: [{ trait_type: "moment", value: MOMENTS[m].name }, { trait_type: "network", value: "devnet" }],
    properties: { category: "image", files: [{ uri: image, type: "image/png" }] },
  };
}
