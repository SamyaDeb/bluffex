"use client";
// The table on a phone (doc 06 "Works at 360 px wide", doc 12 §5 mobile layout, doc 13 R13).
// Its own layout, not the desktop stage scaled down: opponents as compact pods and the chart
// at the top, board prices and the pot in the middle, and your cards, hand meter, clock and
// the three action buttons fixed at the bottom within thumb reach. In landscape the same
// parts sit in two columns (CSS). Practice, live and spectator tables all use it; a
// spectator has no bottom dock. Same casino materials as the desktop table.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { changePct, direction, handName, pctStr, pointsStr, positionPct, positionPoints, priceStr, usdc } from "@/game/format";
import type { CardBack } from "@/game/cosmetics";
import type { PriceTape } from "@/game/priceTape";
import type { ActionKind, PriceKey, SeatView, TableView } from "@/game/types";
import { ActionLabel, AnimatedNumber, HandDial, Icon, TimerRing, useNow } from "../primitives";
import { CasinoCard } from "./CasinoCard";
import { CashOutSwitch } from "./CashOut";
import { cashedOutTag } from "@/game/cashout";
import { actionButtons, TurnClock, useLivePrice, XpToast, type Preselect } from "./HeroPanel";
import { MarketChart, type ChartMode, type ChartPin } from "./MarketChart";
import { ChipPile, DelayedFlip, handLabel, isSettled, payDelayOf } from "./Seat";
import { Signs } from "./Signs";
import type { Sign } from "./useTableFx";
import { useReduced } from "../useReduced";

const ACTION_MS = 6000;
const STEPS: { key: PriceKey; label: string }[] = [
  { key: "p0", label: "OPEN" },
  { key: "p1", label: "FLOP" },
  { key: "p2", label: "TURN" },
  { key: "p3", label: "CLOSE" },
];

export interface MobileTableProps {
  view: TableView;
  tape: PriceTape;
  frozenAt?: number;
  pendingAction: ActionKind | null;
  onAct?: (a: ActionKind) => void;
  onSitBack?: () => void;
  preselect: Preselect;
  setPreselect: (p: Preselect) => void;
  signs: Sign[];
  pins: ChartPin[];
  mode: ChartMode;
  reward?: { lines: { label: string; xp: number; private?: boolean }[]; levelUp: number | null } | null;
  emotes?: Record<number, string | null>;
  peekMode?: boolean;
  cardBack?: CardBack;
  /** Live banners (sending, reconnecting, session, sit in…): placed in the flow, never over the table. */
  overlay?: React.ReactNode;
  /** Extra layers drawn over the chart (win effects). */
  effects?: React.ReactNode;
  /** Tutorial: only this action is on. */
  guided?: { only: ActionKind | null };
  /** A control in the dock, shown only between your hands (Withdraw to my wallet). */
  dockAction?: React.ReactNode;
  /** Cash Out: lock (or hold) with your next action this street. */
  onCashOut?: (on: boolean) => void;
}

export function MobileTable(p: MobileTableProps) {
  const { view } = p;
  const hero = view.heroSeat !== null ? view.seats[view.heroSeat] : null;
  // Opponents left to right, clockwise from the viewer's left (seat 0 first for a spectator).
  const start = view.heroSeat !== null ? view.heroSeat + 1 : 0;
  const opps: SeatView[] = [];
  for (let i = 0; i < view.maxSeats; i++) {
    const s = view.seats[(start + i) % view.maxSeats];
    if (s && !s.isHero) opps.push(s);
  }
  return (
    <div className={`mt ${hero ? "has-dock" : "no-dock"} mt-stage-${view.stage}`} data-layout="compact">
      <div className="mt-main">
        <div className={`mt-opps mt-opps-${Math.max(1, opps.length)}`} role="list" aria-label="Players at the table">
          {opps.map((s) => (
            <MobilePod key={s.seat} seat={s} view={view} frozenAt={p.frozenAt} emote={p.emotes?.[s.seat] ?? null} />
          ))}
          {opps.length === 0 && <span className="mt-empty">Waiting for players…</span>}
        </div>
        <div className="mt-chart">
          <MarketChart view={view} tape={p.tape} pins={p.pins} mode={p.mode} frozenAt={p.frozenAt} />
          {p.effects}
          <div className="mt-signs">
            <Signs signs={p.signs} view={view} />
          </div>
          {p.reward && (
            <div className="mt-toast">
              <XpToast lines={p.reward.lines} levelUp={p.reward.levelUp} />
            </div>
          )}
        </div>
        <MobileBoard view={view} frozenAt={p.frozenAt} />
        {p.overlay && <div className="mt-banners">{p.overlay}</div>}
      </div>
      {hero && <MobileDock {...p} hero={hero} />}
    </div>
  );
}

function MobilePod({ seat, view, frozenAt, emote }: { seat: SeatView; view: TableView; frozenAt?: number; emote: string | null }) {
  const settled = isSettled(view);
  const showCards = seat.inHand && seat.status !== "folded" && view.stage !== "waiting";
  const button = view.button === seat.seat && view.handNumber > 0 && view.stage !== "waiting";
  const revealOrder = seat.revealed ? view.seats.filter((s) => s?.revealed && !s.isHero).findIndex((s) => s!.seat === seat.seat) : 0;
  const cls = [
    "mpod",
    seat.isActor ? "is-acting" : "",
    seat.status === "folded" ? "is-folded" : "",
    seat.status === "sittingOut" ? "is-out" : "",
    seat.isWinner && settled ? "is-winner" : "",
  ].join(" ");
  return (
    <div role="listitem" className={cls} data-seat-pod={seat.seat} aria-label={`${seat.name}${seat.isBot ? ", bot" : ""}${seat.isActor ? ", acting" : ""}`}>
      <div className="mpod-top">
        <TimerRing deadline={seat.isActor ? view.actionDeadline : null} totalMs={ACTION_MS} size={40} stroke={3} frozenAt={frozenAt} color="var(--c-gold)">
          <span className={`pod-avatar mpod-avatar ${seat.isBot ? "is-bot" : ""}`} data-seat={seat.seat % 4} aria-hidden>
            {seat.isBot ? <Icon name="bot" size={18} /> : seat.name.slice(0, 1).toUpperCase()}
          </span>
        </TimerRing>
        <span className={`mpod-cards ${seat.revealed ? "is-revealed" : ""}`}>
          {showCards &&
            [0, 1].map((i) => (
              <DelayedFlip key={`${view.handNumber}-${i}`} value={seat.revealed ? seat.revealed[i] : null} delayMs={frozenAt !== undefined ? 0 : 400 + revealOrder * 400} win={seat.isWinner && !!seat.revealed} tilt={0} />
            ))}
        </span>
        {button && (
          <span className="mt-dealer" title="Dealer button" aria-label="Dealer button">
            D
          </span>
        )}
      </div>
      <div className="mpod-name">
        <span className="mpod-name-t">{seat.name}</span>
        {seat.isBot && <span className="pod-bot">BOT</span>}
      </div>
      <div className="mpod-row">
        <AnimatedNumber className="mpod-stack mono" value={seat.stack} delay={settled ? payDelayOf(view) + 0.35 : 0} />
        {seat.bet > 0 && <span className="mpod-bet mono" title="Bet this round">{usdc(seat.bet)}</span>}
        {!settled && seat.blind && seat.inHand && <span className="mpod-blind">{seat.blind}</span>}
      </div>
      <div className="mpod-under">
        {/* a settled hand's line first: a seat sat out at settlement (short stack) still shows it */}
        {settled && seat.revealed ? (
          <span className="pod-score">
            {handLabel(seat.revealed[0] + seat.revealed[1])}
            {seat.scorePct !== null && <b className={seat.scorePct > 0 ? "up" : seat.scorePct < 0 ? "down" : ""}> {pctStr(seat.scorePct, 2)}</b>}
            {cashedOutTag(seat) && <span className="pod-cashout" data-testid="cashed-out">{cashedOutTag(seat)}</span>}
          </span>
        ) : settled && seat.net !== null && seat.net !== 0 && seat.inHand ? (
          <span className={`pod-net mono ${seat.net > 0 ? "up" : "down"}`}>
            {seat.net > 0 ? "+" : "−"}
            {usdc(Math.abs(seat.net))}
          </span>
        ) : seat.status === "sittingOut" ? (
          <span className="alabel alabel-fold">SITTING OUT</span>
        ) : (
          seat.last && seat.last.kind !== "sb" && seat.last.kind !== "bb" && <ActionLabel action={seat.last} />
        )}
      </div>
      <AnimatePresence>
        {emote && (
          <motion.span key={emote} className="mpod-emote" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
            {emote}
          </motion.span>
        )}
      </AnimatePresence>
      {seat.disconnected && <span className="mpod-dc">reconnecting…</span>}
    </div>
  );
}

/** The four board prices (OPEN, FLOP, TURN, CLOSE) and the pot. */
function MobileBoard({ view, frozenAt }: { view: TableView; frozenAt?: number }) {
  const now = useNow(frozenAt, 100);
  const p0 = view.prices.p0?.price ?? null;
  const w = view.stage === "window" ? view.window : null;
  const waiting = view.stage === "waiting" && !!view.nextHandAt;
  return (
    <div className="mt-mid">
      <div className={`mt-pot ${view.totalPot === 0 && !waiting ? "is-empty" : ""}`}>
        {waiting ? (
          <span className="mt-pot-read" aria-live="off">
            <small>NEXT HAND</small>
            <b className="mono">{Math.max(0, Math.ceil((view.nextHandAt! - now) / 1000))}</b>
          </span>
        ) : (
          <>
            <ChipPile amount={Math.max(view.pot, 1_000_000)} max={3} />
            <span className="mt-pot-read">
              <small>POT</small>
              <AnimatedNumber className="mono" value={view.totalPot} delay={0.2} />
            </span>
          </>
        )}
      </div>
      <ol className="mt-board" aria-label="Board prices">
        {STEPS.map((st) => {
          const cap = view.prices[st.key];
          const active = !cap && w?.key === st.key;
          const ch = cap && p0 !== null && st.key !== "p0" ? changePct(cap.price, p0) : null;
          const val = cap
            ? ch === null
              ? `$${priceStr(cap.price)}`
              : `${ch > 0 ? "▲" : ch < 0 ? "▼" : "●"} ${pctStr(Math.abs(ch), 2).replace(/^\+/, "")}`
            : active
              ? `${Math.max(0, (w!.endsAt - now) / 1000).toFixed(1)}s`
              : "—";
          return (
            <li key={st.key} className={`mt-slot ${cap ? "is-done" : ""} ${active ? "is-active" : ""} ${st.key === "p3" ? "is-close" : ""}`}>
              <b>{st.label}</b>
              <span className={`mono ${ch === null ? "" : ch > 0 ? "up" : ch < 0 ? "down" : ""}`}>{val}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Your cards, hand, meter and clock, then Fold / Check-Call / Raise. Fixed at the bottom. */
function MobileDock({ view, tape, frozenAt, pendingAction, onAct, onSitBack, preselect, setPreselect, peekMode, cardBack, guided, hero, dockAction, onCashOut }: MobileTableProps & { hero: SeatView }) {
  const reduce = useReduced();
  const live = useLivePrice(tape, frozenAt);
  const cards = view.heroCards;
  const net = cards ? cards[0] + cards[1] : 0;
  const p0 = view.prices.p0?.price ?? null;
  const locked = view.heroCashOut?.locked ?? null; // your own lock, as seen on chain
  const ref = locked?.price ?? view.prices.p3?.price ?? live;
  const folded = hero.status === "folded";
  const settled = isSettled(view);
  const [peeking, setPeeking] = useState(false);
  const [landed, setLanded] = useState(true);
  useEffect(() => {
    if (view.stage !== "dealing" || frozenAt !== undefined) return setLanded(true);
    setLanded(false);
    const id = setTimeout(() => setLanded(true), reduce ? 300 : 900);
    return () => clearTimeout(id);
  }, [view.stage, view.handNumber, frozenAt, reduce]);
  const faceUp = landed && (!peekMode || peeking);
  const meter = cards && faceUp && p0 !== null && ref !== null && !folded ? positionPct(net, ref, p0) : null;
  const pts = cards && faceUp && !folded ? positionPoints(net, ref, p0) : null; // your own hand only
  const myTurn = !!view.heroLegal && view.actor === view.heroSeat;
  const dialReady = !!cards && p0 !== null && !folded && faceUp;
  const button = view.button === hero.seat && view.handNumber > 0 && view.stage !== "waiting";
  const buttons = actionButtons({
    view,
    pendingAction,
    onAct,
    onSitBack,
    myTurn,
    preselect,
    setPreselect,
    canPreselect: !!hero.inHand && hero.status === "active" && !settled && view.stage !== "waiting" && !myTurn,
    guided,
  });
  const tone = folded || !cards || !faceUp ? "is-zero" : `is-${direction(net) === "long" ? "up" : direction(net) === "short" ? "down" : "flat"}`;
  return (
    <section className={`mt-dock ${myTurn ? "is-turn" : ""} ${folded ? "is-folded" : ""} ${hero.isWinner && settled ? "is-winner" : ""}`} aria-label="Your seat">
      <div className="mt-me">
        <div
          className="mt-cards"
          aria-label={cards && faceUp && !folded ? `Your cards: ${handName(net)}. Only you can see them` : "Your cards, only you can see them"}
          onPointerDown={() => setPeeking(true)}
          onPointerUp={() => setPeeking(false)}
          onPointerLeave={() => setPeeking(false)}
        >
          {cards ? (
            cards.map((c, i) => (
              <motion.span
                key={`${view.handNumber}-${i}`}
                className="mt-card"
                initial={frozenAt !== undefined ? false : reduce ? { opacity: 0 } : { opacity: 0, y: -24 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: 0.1 + i * 0.12 }}
              >
                <CasinoCard value={c} faceDown={!faceUp} back={cardBack} size="md" dim={folded} tilt={i === 0 ? -4 : 4} />
              </motion.span>
            ))
          ) : (
            <>
              <span className="hero-slot mt-slotcard" />
              <span className="hero-slot mt-slotcard" />
            </>
          )}
          {button && (
            <span className="mt-dealer mt-dealer-me" title="Dealer button" aria-label="Dealer button">
              D
            </span>
          )}
        </div>
        <div className="mt-read">
          <span className={`mt-hand hero-caption ${tone}`}>
            <Icon name="lock" size={12} />
            {folded ? "FOLDED" : cards && faceUp ? handName(net) : "YOUR CARDS"}
          </span>
          <span className={`mt-meter ${folded ? "is-off" : ""}`}>
            <HandDial bare pct={meter} ready={dialReady} net={cards && faceUp ? net : null} />
            <b className={`mono mt-pts ${!dialReady || !pts ? "is-zero" : pts > 0 ? "up" : "down"} ${locked && dialReady ? "is-locked" : ""}`} data-testid="dock-points">
              {dialReady && pts !== null ? `${locked ? "LOCKED" : pts > 0 ? "▲" : pts < 0 ? "▼" : "●"} ${pointsStr(pts)}` : "—"}
              {dialReady && meter !== null && <small>{locked ? `at ${locked.street.toUpperCase()}` : pctStr(meter)}</small>}
            </b>
          </span>
          <span className="mt-you">
            <span>You</span>
            <AnimatedNumber className="mono" value={hero.stack} delay={settled ? payDelayOf(view) + 0.35 : 0} />
            {!settled && hero.blind && hero.inHand && <span className="mpod-blind">{hero.blind}</span>}
            {hero.bet > 0 && !settled && <span className="mpod-bet mono">{usdc(hero.bet)}</span>}
            {settled && hero.net !== null && hero.net !== 0 && hero.inHand && <span className={`hero-net mono ${hero.net > 0 ? "up" : "down"}`}>{hero.net > 0 ? `+${usdc(hero.net)}` : `−${usdc(-hero.net)}`}</span>}
            {!settled && hero.last && hero.last.kind !== "sb" && hero.last.kind !== "bb" && <ActionLabel action={hero.last} pending={!!pendingAction} />}
          </span>
        </div>
        <div className="mt-clock hero-clock">
          <TurnClock view={view} frozenAt={frozenAt} myTurn={myTurn} folded={folded} />
        </div>
      </div>
      <CashOutSwitch view={view} onCashOut={onCashOut} variant="dock" />
      <div className="mt-actions" role="group" aria-label="Actions">
        {buttons}
      </div>
      {dockAction && (!hero.inHand || settled || view.stage === "waiting") && <div className="mt-dock-extra">{dockAction}</div>}
    </section>
  );
}
