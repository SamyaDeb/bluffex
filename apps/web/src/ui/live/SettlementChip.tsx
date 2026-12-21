"use client";
// "Hand #N · Pot paid on-chain · latest result": after each settled hand, for players and spectators alike.
// It links the table's public Hand account on the private rollup, whose `last_result` holds
// the pot, rake, payouts and prices of the hand just settled. It does not link the settle
// transaction, because nobody but the crank that sent it can find its signature
// (chain/explorer.ts has the reason).
import { useEffect, useState } from "react";
import type { OnchainSource } from "@/chain/source";
import { settings } from "@/chain/config";
import { perExplorerAddress } from "@/chain/explorer";
import { LATEST_RESULT_NOTE, settlementLine, type SettlementLine } from "@/game/settlement";
import type { TableView } from "@/game/types";
import { Icon } from "../primitives";

/** `banner`: in the live banners (desktop, and a phone spectator). `dock`: one 48 px link in
 *  the phone dock's between-hands row, where a seated player's banners have no room. */
export function SettlementChip({ view, source, variant = "banner" }: { view: TableView; source: OnchainSource; variant?: "banner" | "dock" }) {
  const [shown, setShown] = useState<SettlementLine | null>(null);
  const line = settlementLine(view);
  useEffect(() => {
    if (line && line.handNumber !== shown?.handNumber) setShown(line);
  }, [line, shown]);
  // Kept until the next hand's betting starts.
  const live = view.stage === "betting" || view.stage === "window";
  if (!shown || (live && view.handNumber > shown.handNumber)) return null;
  const href = perExplorerAddress(source.keys.hand.toBase58(), settings.perRpc);
  if (variant === "dock")
    return (
      <a className="pill mt-settle" href={href} target="_blank" rel="noreferrer" data-testid="settle-chip-dock" data-hand={shown.handNumber} title={`${shown.detail}. ${LATEST_RESULT_NOTE}`}>
        <Icon name="lock" size={14} />
        {shown.title} · latest result
      </a>
    );
  return (
    <div className="live-banner is-quiet settle-chip" data-testid="settle-chip" data-hand={shown.handNumber}>
      <Icon name="lock" size={13} />
      <b>{shown.title}</b>
      <span className="mono small settle-detail">{shown.detail}</span>
      <a href={href} target="_blank" rel="noreferrer" data-testid="settle-link" title={LATEST_RESULT_NOTE}>
        latest result <Icon name="eye" size={12} />
      </a>
    </div>
  );
}
