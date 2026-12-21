"use client";
// The hero's console, one row: cards, position dial, clock, then the three action
// buttons stacked in their own tray. Everything private here comes from the viewer's own cards only.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { direction, handName, pctStr, pointsStr, positionPct, positionPoints, usdc } from "@/game/format";
import type { PriceTape } from "@/game/priceTape";
import type { CardBack } from "@/game/cosmetics";
import type { ActionKind, TableView } from "@/game/types";
import { ActionLabel, AnimatedNumber, HandDial, Icon, useNow } from "../primitives";
import { T, ease } from "../motion";
import { play } from "../sound";
import { CasinoCard } from "./CasinoCard";
import { DEALER_POINT, HERO } from "./geometry";
import { isSettled, payDelayOf } from "./Seat";
import { useReduced } from "../useReduced";
import { CashOutSwitch } from "./CashOut";

/** Latest price, throttled to ~10 fps for the meter. */
export function useLivePrice(tape: PriceTape, frozenAt?: number) {
  const [p, setP] = useState(() => (frozenAt !== undefined ? tape.at(frozenAt)?.price : tape.last()?.price) ?? null);
  useEffect(() => {
    if (frozenAt !== undefined) {
      setP(tape.at(frozenAt)?.price ?? null);
      return;
    }
    const id = setInterval(() => setP(tape.last()?.price ?? null), 100);
    return () => clearInterval(id);
  }, [tape, frozenAt]);
  return p;
}

export type Preselect = "checkfold" | "check" | null;

export interface XpInfo {
  level: number;
  progress: number;
  into: number;
  need: number;
}

const ACTION_MS = 6000;

export function HeroPanel({
  view,
  tape,
  frozenAt,
  pendingAction,
  onAct,
  onSitBack,
  preselect,
  setPreselect,
  xp,
  peekMode,
  cardBack,
  guided,
  onCashOut,
}: {
  guided?: { only: ActionKind | null };
  /** Cash Out: lock (or hold) with your next action this street. */
  onCashOut?: (on: boolean) => void;
  view: TableView;
  tape: PriceTape;
  frozenAt?: number;
  pendingAction: ActionKind | null;
  onAct?: (a: ActionKind) => void;
  onSitBack?: () => void;
  preselect: Preselect;
  setPreselect: (p: Preselect) => void;
  xp?: XpInfo | null;
  peekMode?: boolean;
  cardBack?: CardBack;
}) {
  const reduce = useReduced();
  const live = useLivePrice(tape, frozenAt);
  const hero = view.heroSeat !== null ? view.seats[view.heroSeat] : null;
  const cards = view.heroCards;
  const net = cards ? cards[0] + cards[1] : 0;
  const p0 = view.prices.p0?.price ?? null;
  // Once your lock is on chain your score is fixed at its price; the meter stops there.
  const locked = view.heroCashOut?.locked ?? null;
  const ref = locked?.price ?? view.prices.p3?.price ?? live;
  const folded = hero?.status === "folded";
  const settled = isSettled(view);

  const [landed, setLanded] = useState(true);
  useEffect(() => {
    if (view.stage !== "dealing" || frozenAt !== undefined) {
      setLanded(true);
      return;
    }
    setLanded(false);
    const id = setTimeout(() => setLanded(true), 1000);
    return () => clearTimeout(id);
  }, [view.stage, view.handNumber, frozenAt]);
  const [peeking, setPeeking] = useState(false);
  const faceUp = landed && (!peekMode || peeking);
  const meter = cards && faceUp && p0 !== null && ref !== null && !folded ? positionPct(net, ref, p0) : null;
  // Your own hand only: points from your two cards and the live price against OPEN.
  const pts = cards && faceUp && !folded ? positionPoints(net, ref, p0) : null;

  if (!hero) return null;
  const myTurn = !!view.heroLegal && view.actor === view.heroSeat;
  const dialReady = !!cards && p0 !== null && !folded && faceUp;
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

  return (
    <div className={`hero ${myTurn ? "is-turn" : ""} ${folded ? "is-folded" : ""} ${hero.isWinner && settled ? "is-winner" : ""}`} style={{ left: HERO.x, top: HERO.y }}>
      <div className="hero-tab">
        <span>You</span>
        <AnimatedNumber className="mono" value={hero.stack} delay={settled ? payDelayOf(view) + 0.35 : 0} />
        {!settled && hero.blind && hero.inHand && <span className="hero-blind">{hero.blind}</span>}
        {settled && hero.net !== null && hero.net !== 0 && hero.inHand && <span className={`hero-net mono ${hero.net > 0 ? "up" : "down"}`}>{hero.net > 0 ? `+${usdc(hero.net)}` : `−${usdc(-hero.net)}`}</span>}
        {!settled && hero.last && hero.last.kind !== "sb" && hero.last.kind !== "bb" && <ActionLabel action={hero.last} pending={!!pendingAction} />}
      </div>

      {/* your two cards (private), captioned with your hand */}
      <div
        className="hero-cell hero-gauge hero-cards"
        aria-label="Your cards, only you can see them"
        onPointerDown={() => setPeeking(true)}
        onPointerUp={() => setPeeking(false)}
        onPointerLeave={() => setPeeking(false)}
      >
        <span className="hero-gauge-body hero-fan">
          {cards ? (
            cards.map((c, i) => (
              <motion.span
                key={`${view.handNumber}-${i}`}
                className="hero-card"
                initial={frozenAt !== undefined || reduce ? false : { x: DEALER_POINT.x - HERO.x, y: DEALER_POINT.y - HERO.y, opacity: 0, scale: 0.6 }}
                animate={{ x: 0, y: folded ? 8 : 0, opacity: 1, scale: 1 }}
                transition={{ duration: T.slide + 0.15, ease, delay: 0.15 + i * 0.16 }}
              >
                <CasinoCard value={c} faceDown={!faceUp} back={cardBack} size="lg" dim={folded} tilt={i === 0 ? -10 : 10} />
              </motion.span>
            ))
          ) : (
            <>
              <span className="hero-slot" style={{ rotate: "-10deg" }} />
              <span className="hero-slot" style={{ rotate: "10deg" }} />
            </>
          )}
        </span>
        <span className={`hero-caption ${folded || !cards || !faceUp ? "is-zero" : `is-${direction(net) === "long" ? "up" : direction(net) === "short" ? "down" : "flat"}`}`} title="Only you can see your cards">
          <Icon name="lock" size={11} />
          {folded ? "FOLDED" : cards && faceUp ? handName(net) : "YOUR CARDS"}
        </span>
      </div>

      {/* live position dial, captioned with your % */}
      <div className={`hero-cell hero-gauge hero-read ${folded ? "is-off" : ""}`}>
        <span className="hero-gauge-body">
          <HandDial bare pct={meter} ready={dialReady} net={cards && faceUp ? net : null} />
        </span>
        <span className={`hero-caption hero-pts mono ${!dialReady || !pts ? "is-zero" : pts > 0 ? "is-up" : "is-down"} ${locked && dialReady ? "is-locked" : ""}`} data-testid="hero-points" aria-label={dialReady && pts !== null ? `${locked ? "Locked at" : "Your hand is at"} ${pointsStr(pts)}` : "Your hand meter"}>
          <b>{dialReady ? (locked ? `LOCKED ${pointsStr(pts)}` : pointsStr(pts)) : "—"}</b>
          {dialReady && meter !== null && <small>{locked ? `at ${locked.street.toUpperCase()}` : pctStr(meter)}</small>}
        </span>
      </div>

      {/* clock, captioned below */}
      <div className="hero-cell hero-gauge hero-clock">
        <TurnClock view={view} frozenAt={frozenAt} myTurn={myTurn} folded={folded} />
      </div>

      {/* the three actions, stacked in their own tray */}
      <div className="hero-stack">
        {buttons}
      </div>

      <CashOutSwitch view={view} onCashOut={onCashOut} />

    </div>
  );
}

const CAPTURE_NAME = { p0: "OPEN", p1: "FLOP", p2: "TURN", p3: "CLOSE" } as const;

/**
 * The clock and its one-word caption. Seconds in the ring, and below it what they count:
 * your turn, the capture the chart window is waiting for, who else is acting, or the next hand.
 */
export function TurnClock({ view, frozenAt, myTurn, folded }: { view: TableView; frozenAt?: number; myTurn: boolean; folded: boolean }) {
  const now = useNow(frozenAt, 100);
  let ring: React.ReactNode = <Ring frac={0} tone="idle" aria="Timer" />;
  let caption: React.ReactNode = null;
  let tone = "";
  if (view.stage === "window" && view.window) {
    const left = Math.max(0, (view.window.endsAt - now) / 1000);
    const total = (view.window.endsAt - view.window.startsAt) / 1000;
    const name = CAPTURE_NAME[view.window.key];
    ring = <Ring frac={left / total} label={left.toFixed(1)} tone="chart" aria={`${name} capture`} />;
    caption = name;
    tone = "is-chart";
  } else if (myTurn && view.actionDeadline) {
    const left = Math.max(0, (view.actionDeadline - now) / 1000);
    const urgent = left < 2;
    ring = <Ring frac={left / (ACTION_MS / 1000)} label={left.toFixed(1)} tone={urgent ? "urgent" : "gold"} aria="Your turn" />;
    caption = "YOUR TURN";
    tone = urgent ? "is-urgent" : "is-gold";
  } else if (!folded && view.actor !== null && view.actionDeadline && view.seats[view.actor]) {
    const left = Math.max(0, (view.actionDeadline - now) / 1000);
    const name = view.seats[view.actor]!.name;
    ring = <Ring frac={left / (ACTION_MS / 1000)} label={left.toFixed(1)} tone="other" aria={`${name} to act`} />;
    caption = name;
  } else if (view.stage === "waiting" && view.nextHandAt) {
    const left = Math.max(0, (view.nextHandAt - now) / 1000);
    ring = <Ring frac={left / 3} label={Math.ceil(left).toString()} tone="other" aria="Next hand" />;
    caption = "NEXT HAND";
  }
  return (
    <>
      <span className="hero-gauge-body">{ring}</span>
      <span className={`hero-caption ${tone} ${caption ? "" : "is-empty"}`}>{caption ?? "·"}</span>
    </>
  );
}

function Ring({ frac, label, tone, aria }: { frac: number; label?: string; tone: "gold" | "urgent" | "chart" | "other" | "idle"; aria: string }) {
  const r = 46;
  const c = 2 * Math.PI * r;
  return (
    <span className={`tring tring-${tone}`} role="timer" aria-label={label ? `${aria}: ${label} seconds` : aria}>
      <svg width="108" height="108" viewBox="0 0 108 108" aria-hidden>
        <circle cx="54" cy="54" r={r} className="tring-track" />
        <circle cx="54" cy="54" r={r} className="tring-bar" strokeDasharray={c} strokeDashoffset={c * (1 - Math.max(0, Math.min(1, frac)))} transform="rotate(-90 54 54)" />
        {!label && (
          <g className="tring-hands">
            <line x1="54" y1="54" x2="54" y2="30" />
            <line x1="54" y1="54" x2="72" y2="54" />
            <circle cx="54" cy="54" r="3" />
          </g>
        )}
      </svg>
      {label && <b className="mono">{label}</b>}
    </span>
  );
}

/** The three action buttons, top to bottom: [Fold, Check / Call, Raise]. */
export function actionButtons({
  view,
  pendingAction,
  onAct,
  onSitBack,
  myTurn,
  preselect,
  setPreselect,
  canPreselect,
  guided,
}: {
  view: TableView;
  pendingAction: ActionKind | null;
  onAct?: (a: ActionKind) => void;
  onSitBack?: () => void;
  myTurn: boolean;
  preselect: Preselect;
  setPreselect: (p: Preselect) => void;
  canPreselect: boolean;
  /** Tutorial: only this action is on (null: none); no pre-selection. */
  guided?: { only: ActionKind | null };
}): [React.ReactNode, React.ReactNode, React.ReactNode] {
  const hero = view.seats[view.heroSeat!]!;
  if (guided) canPreselect = false;
  const off = (k: ActionKind) => !!guided && guided.only !== k;
  const legal = view.heroLegal;
  const sending = pendingAction !== null;
  const act = (k: ActionKind) => {
    play("click");
    onAct?.(k);
  };
  const toggle = (p: Exclude<Preselect, null>) => {
    play("click");
    setPreselect(preselect === p ? null : p);
  };
  if (hero.status === "sittingOut") {
    return [
      <button key="fold" className="cbtn cbtn-fold" disabled>
        Fold
      </button>,
      <button key="mid" className="cbtn cbtn-call is-armed" onClick={onSitBack}>
        I&apos;m back
      </button>,
      <button key="aggr" className="cbtn cbtn-raise" disabled>
        Raise
      </button>,
    ];
  }
  const callLabel = legal?.call != null ? `Call ${usdc(legal.call)}` : "Check";
  const aggrLabel = legal?.bet != null ? `Bet ${usdc(legal.bet)}` : legal?.raise != null ? `Raise to ${usdc(legal.raise)}` : "Raise";
  const canAggr = myTurn && (legal!.bet !== null || legal!.raise !== null);
  const midKind: ActionKind = legal?.call != null ? "call" : "check";
  const aggrKind: ActionKind = legal?.bet != null ? "bet" : "raise";
  // Off-turn, Fold and Check arm a pre-selected action (check/fold, check) that fires when your turn comes.
  return [
      <button
        key="fold"
        className={`cbtn cbtn-fold ${preselect === "checkfold" ? "is-armed" : ""}`}
        disabled={myTurn ? sending || off("fold") : !canPreselect}
        aria-pressed={!myTurn && canPreselect ? preselect === "checkfold" : undefined}
        title={!myTurn && canPreselect ? "Check or fold when your turn comes" : undefined}
        onClick={() => (myTurn ? act("fold") : toggle("checkfold"))}
        aria-keyshortcuts="F"
      >
        {pendingAction === "fold" ? <Spinner /> : "Fold"}
      </button>,
      <button
        key="mid"
        className={`cbtn cbtn-call ${preselect === "check" ? "is-armed" : ""}`}
        disabled={myTurn ? sending || off(midKind) : !canPreselect}
        aria-pressed={!myTurn && canPreselect ? preselect === "check" : undefined}
        title={!myTurn && canPreselect ? "Check when your turn comes" : undefined}
        onClick={() => (myTurn ? act(midKind) : toggle("check"))}
        aria-keyshortcuts="C"
      >
        {pendingAction === "call" || pendingAction === "check" ? <Spinner /> : myTurn ? callLabel : "Check"}
      </button>,
      <button key="aggr" className="cbtn cbtn-raise" disabled={!canAggr || sending || off(aggrKind)} onClick={() => act(aggrKind)} aria-keyshortcuts="R">
        {pendingAction === "bet" || pendingAction === "raise" ? <Spinner /> : aggrLabel}
      </button>,
  ];
}

function Spinner() {
  return <span className="spinner" aria-label="sending" />;
}

/** Hand-end XP lines (private ones marked). */
export function XpToast({ lines, levelUp }: { lines: { label: string; xp: number; private?: boolean }[]; levelUp: number | null }) {
  return (
    <AnimatePresence>
      {(lines.length > 0 || levelUp) && (
        <motion.div className="xptoast" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.3, ease }}>
          {levelUp && <div className="xptoast-level">LEVEL {levelUp}</div>}
          {lines.map((l, i) => (
            <motion.div key={l.label} className={`xptoast-line ${l.private ? "is-private" : ""}`} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.1 + i * 0.12 }}>
              <span>
                {l.private && <Icon name="lock" size={12} />} {l.label}
              </span>
              {l.xp > 0 && <b className="mono">+{l.xp} XP</b>}
            </motion.div>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
