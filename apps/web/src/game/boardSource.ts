// What the table may claim about its price. Only a live table may say "DEVNET".
import type { TableView } from "./types";

export interface BoardSourceLabel {
  /** Badge next to the table name. */
  badge: string;
  title: string;
  /** Shown beside the price in the chart header; null when the price is the live feed. */
  priceNote: string | null;
  /** The balance is local practice chips, not an on-chain balance. */
  practiceChips: boolean;
}

export function boardSourceLabel(source: TableView["boardSource"]): BoardSourceLabel {
  switch (source) {
    case "live":
      return { badge: "DEVNET", title: "Solana devnet with test USDC only", priceNote: null, practiceChips: false };
    case "practice":
      return { badge: "PRACTICE", title: "Practice hand with a scripted price. Nothing is on-chain.", priceNote: "Scripted price", practiceChips: true };
    case "simulated":
      return { badge: "SIMULATED PRICE", title: "Practice table with a simulated price. Nothing is on-chain.", priceNote: "Simulated price", practiceChips: true };
  }
}
