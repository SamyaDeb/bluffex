"use client";
import Link from "next/link";
import { useState } from "react";
import { boardSourceLabel } from "@/game/boardSource";
import { usdc } from "@/game/format";
import { Icon } from "../primitives";
import { Eyes, Wordmark } from "../Brand";
import type { TableView } from "@/game/types";

export function TopBar({ view, balance, right }: { view?: TableView; balance?: number; right?: React.ReactNode }) {
  const seated = view ? view.seats.filter(Boolean).length : 0;
  const [fair, setFair] = useState(false);
  const source = view ? boardSourceLabel(view.boardSource) : null;
  return (
    <header className="topbar">
      <Link href="/" className="tb-logo" style={{ color: "inherit", textDecoration: "none" }}>
        <span className="tb-gem" aria-hidden>
          <Eyes />
        </span>
        <Wordmark />
      </Link>
      {view && (
        <>
          <span className="tb-sep" />
          <span className="tb-item">0.5 / 1 Blinds</span>
          <span className="tb-sep" />
          <span className="tb-item">
            {seated} / {view.maxSeats} Seats
          </span>
          {view.handNumber > 0 && (
            <>
              <span className="tb-sep" />
              <span className="tb-item muted">Hand #{view.handNumber}</span>
            </>
          )}
        </>
      )}
      <span className="tb-spacer" />
      {right}
      {source && (
        <span className="tb-devnet" title={source.title}>
          {source.badge}
        </span>
      )}
      {balance !== undefined && (
        <>
          <span className="tb-sep" />
          <span className="tb-item" title={balanceTitle(source?.practiceChips)}>
            {source?.practiceChips ? "Practice chips" : "Balance"} <span className="mono">{usdc(balance)}</span>
          </span>
        </>
      )}
      {view && (
        <>
          <span className="tb-sep" />
          <button className="tb-link" onClick={() => setFair((f) => !f)} aria-expanded={fair}>
            Fairness
          </button>
          {fair && (
            <div className="tb-fair" role="dialog" aria-label="Fairness">
              <b>Hand #{view.handNumber}</b>
              <p>Cards are dealt by VRF plus each player&apos;s private randomness on the private rollup. Hole cards stay private; only showdown hands are revealed.</p>
              <p>Board prices are the SOL/USD feed at fixed capture times: OPEN 1 s after pre-flop, then each street&apos;s window end.</p>
              <p className="muted">This practice table runs on a local dev engine with a simulated price. Deck commitment and program ID appear here once the on-chain table exists.</p>
            </div>
          )}
        </>
      )}
    </header>
  );
}

function balanceTitle(practiceChips: boolean | undefined) {
  return practiceChips ? "Practice chips for this table only. They have no value." : "Private balance: only you can see it";
}

/**
 * The game page's HUD instead of the navbar. Top-left: a plate with home, the hand
 * number and where the price comes from. Top-right: the balance (practice chips unless
 * the table is live), fairness and the page's own icon buttons (emote, settings).
 */
export function TableHud({ view, balance, right, title = "Practice table", fairness, home = "/" }: { view: TableView; balance?: number; right?: React.ReactNode; title?: string; fairness?: React.ReactNode; home?: string }) {
  const [fair, setFair] = useState(false);
  const source = boardSourceLabel(view.boardSource);
  return (
    <>
      <div className="hud hud-l">
        <div className="hud-plate">
          <Link href={home} className="hud-home" aria-label="Back to home" title="Back to home">
            <Eyes />
            <Wordmark />
          </Link>
          <span className="hud-table">
            <b>
              <i className={`hud-dot hud-src-${view.boardSource}`} aria-hidden />
              {title}
            </b>
            <small>
              <span className={`hud-devnet hud-src-${view.boardSource}`} title={source.title}>
                {source.badge}
              </span>
              {" · "}
              {view.handNumber > 0 ? `Hand #${view.handNumber}` : "Waiting"} · 0.5 / 1
            </small>
          </span>
        </div>
      </div>
      <div className="hud hud-r">
        <div className="hud-plate hud-plate-r">
          <span className="hud-icons">
            <button className="hud-icon" onClick={() => setFair((f) => !f)} aria-expanded={fair} aria-label="Fairness" title="Fairness">
              <Icon name="info" size={17} />
            </button>
            {right}
          </span>
          {balance !== undefined && (
            <span className="hud-balance" title={balanceTitle(source.practiceChips)}>
              <span className="hud-balance-coin" aria-hidden>
                $
              </span>
              <span className="mono">{usdc(balance)}</span>
              <small>{source.practiceChips ? "PRACTICE CHIPS" : "USDC\u00a0🔒"}</small>
            </span>
          )}
        </div>
        {fair && (
          <div className="tb-fair hud-fair" role="dialog" aria-label="Fairness">
            <b>Hand #{view.handNumber}</b>
            {fairness ?? (
              <>
                <p>Cards are dealt by VRF plus each player&apos;s private randomness on the private rollup. Hole cards stay private; only showdown hands are revealed.</p>
                <p>Board prices are the SOL/USD feed at fixed capture times: OPEN 1 s after pre-flop, then each street&apos;s window end.</p>
                <p className="muted">This practice table runs on a local dev engine with a simulated price. Deck commitment and program ID appear here once the on-chain table exists.</p>
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}
