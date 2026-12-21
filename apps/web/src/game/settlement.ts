// What the "Pot paid on-chain" chip says about a settled hand. Public data only: the
// `last_result` the program wrote (pot, rake, payouts, refunds) and the seat names everyone
// sees. Pure, so players and spectators get the same words.
import { usdc } from "./format";
import type { TableView } from "./types";

export interface SettlementLine {
  handNumber: number;
  /** "Hand #N · Pot paid on-chain" or, for a void hand, "Hand #N · Refunded on-chain". The hand
   *  number is in the title because the linked Hand account's `last_result` always holds the
   *  latest settled hand: after the next one settles, the link shows that one instead. */
  title: string;
  detail: string;
}

/** Said next to the link, so nobody expects it to stay on this hand. */
export const LATEST_RESULT_NOTE = "The table's public Hand account on the private rollup. It holds the latest settled hand only: once the next hand settles, it shows that one.";

export function settlementLine(view: TableView): SettlementLine | null {
  const r = view.result;
  if (!r || view.handNumber <= 0) return null;
  const name = (seat: number) => {
    const s = view.seats[seat];
    return s ? `${s.name}${s.isBot ? " (bot)" : ""}` : `Seat ${seat + 1}`;
  };
  if (r.kind === "void") return { handNumber: view.handNumber, title: `Hand #${view.handNumber} · Refunded on-chain`, detail: "void · every bet returned · no rake" };
  const paid = Object.entries(r.payouts)
    .filter(([, v]) => v > 0)
    .map(([seat, v]) => `${name(Number(seat))} ${usdc(v)}`)
    .join(", ");
  return { handNumber: view.handNumber, title: `Hand #${view.handNumber} · Pot paid on-chain`, detail: `pot ${usdc(r.pot)} · rake ${usdc(r.rake)}${paid ? ` · paid ${paid}` : ""}` };
}
