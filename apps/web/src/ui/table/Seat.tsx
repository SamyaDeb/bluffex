"use client";
// Opponent pods (a pill with avatar, name and stack, the two cards fanned above it and
// tucked behind its top edge), bets on the felt, dealer button and payouts.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { pctStr, usdc } from "@/game/format";
import { handValue } from "@/game/table";
import { cashedOutTag } from "@/game/cashout";
import type { SeatView, TableView } from "@/game/types";
import { ActionLabel, AnimatedNumber, Icon, TimerRing } from "../primitives";
import { T, ease } from "../motion";
import { CasinoCard } from "./CasinoCard";
import { DEALER_POINT, HOUSE, POT, slotFor } from "./geometry";
import { revealDuration } from "./useTableFx";
import { useReduced } from "../useReduced";

const ACTION_MS = 6000;
const TOP_ROW_Y = 560;

export function isSettled(view: TableView) {
  return view.stage === "showdown" || view.stage === "foldWin" || view.stage === "void";
}
export function payDelayOf(view: TableView) {
  return view.stage === "showdown" ? revealDuration(view) + 0.3 : 0.5;
}

export function SeatPod({ seat, view, frozenAt, emote, dealIndex }: { seat: SeatView; view: TableView; frozenAt?: number; emote?: string | null; dealIndex: number }) {
  if (seat.isHero) return null;
  const g = slotFor(seat.seat, view);
  const settled = isSettled(view);
  const payDelay = payDelayOf(view);
  const cls = [
    "pod",
    seat.isActor ? "is-acting" : "",
    seat.status === "folded" ? "is-folded" : "",
    seat.status === "sittingOut" ? "is-out" : "",
    seat.isWinner && settled ? "is-winner" : "",
    // seats along the top rail sit just under the chart: their cards tuck deeper so they stay clear of it
    g.pod.y < TOP_ROW_Y ? "is-top-row" : "",
  ].join(" ");
  const revealOrder = seat.revealed ? view.seats.filter((s) => s?.revealed && !s.isHero).findIndex((s) => s!.seat === seat.seat) : 0;
  const showCards = seat.inHand && seat.status !== "folded" && view.stage !== "waiting";
  const n = view.seats.filter((s) => s?.inHand).length;
  return (
    <div className={cls} style={{ left: g.pod.x, top: g.pod.y }} data-seat-pod={seat.seat}>
      <TimerRing deadline={seat.isActor ? view.actionDeadline : null} totalMs={ACTION_MS} size={60} stroke={3} frozenAt={frozenAt} color="var(--gold)">
        <span className={`pod-avatar ${seat.isBot ? "is-bot" : ""}`} data-seat={seat.seat % 4} aria-hidden>
          {seat.isBot ? <Icon name="bot" size={24} /> : seat.name.slice(0, 1).toUpperCase()}
        </span>
      </TimerRing>
      <div className="pod-info">
        <div className="pod-name">
          {seat.name}
          {seat.isBot && <span className="pod-bot">BOT</span>}
        </div>
        <AnimatedNumber className="pod-stack mono" value={seat.stack} delay={settled ? payDelay + 0.35 : 0} />
      </div>
      <div className={`pod-cards ${seat.revealed ? "is-revealed" : ""}`}>
        <AnimatePresence>
          {showCards &&
            [0, 1].map((i) => (
              <motion.span
                key={`${view.handNumber}-${i}`}
                className="pod-card"
                initial={frozenAt !== undefined ? false : { x: DEALER_POINT.x - g.pod.x, y: DEALER_POINT.y - g.pod.y, opacity: 0, scale: 0.6 }}
                animate={{ x: 0, y: 0, opacity: 1, scale: 1 }}
                exit={{ x: POT.x - g.pod.x, y: POT.y - g.pod.y, opacity: 0, scale: 0.5, transition: { duration: 0.35, ease } }}
                transition={{ duration: T.slide + 0.1, ease, delay: (dealIndex + i * n) * T.dealStagger }}
              >
                <DelayedFlip value={seat.revealed ? seat.revealed[i] : null} delayMs={frozenAt !== undefined ? 0 : 400 + revealOrder * 400} win={seat.isWinner && !!seat.revealed} tilt={i === 0 ? -10 : 10} />
              </motion.span>
            ))}
        </AnimatePresence>
      </div>

      <div className="pod-under">
        {/* a revealed seat keeps its showdown line even if it was sat out at settlement (short stack) */}
        {settled && seat.revealed ? (
          <motion.span className="pod-score" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.8 + revealOrder * 0.4 }}>
            {handLabel(handValue(seat.revealed))}
            {seat.scorePct !== null && <b className={seat.scorePct > 0 ? "up" : seat.scorePct < 0 ? "down" : ""}> {pctStr(seat.scorePct, 2)}</b>}
            {cashedOutTag(seat) && <span className="pod-cashout" data-testid="cashed-out">{cashedOutTag(seat)}</span>}
          </motion.span>
        ) : seat.status === "sittingOut" ? (
          <span className="alabel alabel-fold">SITTING OUT</span>
        ) : (
          seat.last && seat.last.kind !== "sb" && seat.last.kind !== "bb" && <ActionLabel action={seat.last} />
        )}
        {settled && seat.net !== null && seat.net !== 0 && seat.inHand && (
          <motion.span
            className={`pod-net mono ${seat.net > 0 ? "up" : "down"}`}
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: payDelay + 0.45, type: "spring", stiffness: 420, damping: 18 }}
          >
            {seat.net > 0 ? "+" : "−"}
            {usdc(Math.abs(seat.net))}
          </motion.span>
        )}
      </div>
      {!settled && seat.blind && seat.inHand && <span className="pod-blind">{seat.blind}</span>}
      <AnimatePresence>
        {emote && (
          <motion.span key={emote} className="pod-emote" initial={{ opacity: 0, y: 10, scale: 0.4 }} animate={{ opacity: 1, y: -40, scale: 1.2 }} exit={{ opacity: 0, y: -70 }} transition={{ duration: 0.45, ease }}>
            {emote}
          </motion.span>
        )}
      </AnimatePresence>
      {seat.disconnected && <span className="pod-dc">reconnecting…</span>}
    </div>
  );
}

export function handLabel(net: number) {
  return net === 0 ? "FLAT" : `${net > 0 ? "LONG" : "SHORT"} ${Math.abs(net)}×`;
}

export function DelayedFlip({ value, delayMs, win, tilt }: { value: number | null; delayMs: number; win: boolean; tilt: number }) {
  const [up, setUp] = useState(value !== null && delayMs === 0);
  useEffect(() => {
    if (value === null) {
      setUp(false);
      return;
    }
    const id = setTimeout(() => setUp(true), delayMs);
    return () => clearTimeout(id);
  }, [value, delayMs]);
  return <CasinoCard value={value} faceDown={!up} size="sm" win={win && up} tilt={tilt} />;
}

/** Chips on the felt for this round; they slide to the pot when the street ends. */
export function BetSpot({ seat, view }: { seat: SeatView; view: TableView }) {
  const reduce = useReduced();
  const g = slotFor(seat.seat, view);
  const key = `${view.handNumber}-${view.street}-${seat.seat}`;
  const dx = g.pod.x - g.bet.x;
  const dy = g.pod.y - g.bet.y;
  return (
    <AnimatePresence>
      {seat.bet > 0 && (
        <motion.div
          key={key}
          className="bet"
          style={{ left: g.bet.x, top: g.bet.y }}
          initial={reduce ? { opacity: 0 } : { x: dx * 0.6, y: dy * 0.6, opacity: 0 }}
          animate={{ x: 0, y: 0, opacity: 1 }}
          exit={reduce ? { opacity: 0 } : { x: POT.x - g.bet.x, y: POT.y - g.bet.y, opacity: 0, transition: { duration: T.sweep, ease } }}
          transition={{ duration: T.chips, ease }}
        >
          <ChipPile amount={seat.bet} />
          <motion.span key={seat.bet} className="bet-amt mono" initial={{ scale: 1.25 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 500, damping: 16 }}>
            {usdc(seat.bet)}
          </motion.span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Thickness of a chip's side band: chips in a pile stack by exactly this much, so they sit flush. */
const CHIP_EDGE = 4;

/** A small stack of USDC chips; height grows with the amount. */
export function ChipPile({ amount, max = 6 }: { amount: number; max?: number }) {
  const n = Math.max(1, Math.min(max, Math.ceil(amount / 1_000_000)));
  return (
    <span className="cpile" style={{ height: 27 + (n - 1) * CHIP_EDGE }} aria-hidden>
      {Array.from({ length: n }).map((_, i) => (
        <span key={i} className={`cchip cchip-${i % 3}`} style={{ bottom: 4 + i * CHIP_EDGE }} />
      ))}
    </span>
  );
}

export function DealerDisc({ view }: { view: TableView }) {
  if (!view.seats[view.button]) return null;
  const g = slotFor(view.button, view);
  return (
    <motion.div className="dealer-disc" initial={false} animate={{ left: g.dealer.x, top: g.dealer.y }} transition={{ duration: 0.35, ease }}>
      D
    </motion.div>
  );
}

/** Pot → winners (and refunds on a void); rake chip → house. */
export function PayoutFlights({ view }: { view: TableView }) {
  const reduce = useReduced();
  const r = view.result;
  if (!r) return null;
  const delay = payDelayOf(view);
  const pays = Object.entries({ ...r.payouts, ...r.refunds }).filter(([, v]) => v > 0);
  return (
    <>
      {pays.flatMap(([s, amt]) => {
        const g = slotFor(Number(s), view);
        const count = reduce ? 1 : 5;
        return Array.from({ length: count }).map((_, i) => (
          <motion.div
            key={`pay-${view.handNumber}-${s}-${i}`}
            className="flight"
            style={{ left: POT.x, top: POT.y }}
            initial={{ x: 0, y: 0, opacity: 0 }}
            animate={reduce ? { opacity: [0, 1, 0] } : { x: g.pod.x - POT.x, y: g.pod.y - POT.y, opacity: [0, 1, 1, 0] }}
            transition={{ duration: T.push + 0.15, ease, delay: delay + i * 0.06 }}
          >
            {i === 0 ? <ChipPile amount={amt} /> : <span className={`cchip cchip-${i % 3} solo`} />}
          </motion.div>
        ));
      })}
      {r.rake > 0 && (
        <motion.div
          key={`rake-${view.handNumber}`}
          className="flight"
          style={{ left: POT.x, top: POT.y }}
          initial={{ opacity: 0 }}
          animate={reduce ? { opacity: [0, 1, 0] } : { opacity: [0, 1, 1, 0], x: [0, HOUSE.x - POT.x], y: [0, HOUSE.y - POT.y] }}
          transition={{ duration: 0.9, delay: delay - 0.25 }}
        >
          <span className="cchip cchip-2 solo" />
        </motion.div>
      )}
    </>
  );
}
