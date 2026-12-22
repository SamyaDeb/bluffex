"use client";
// The game page in the casino style (owner's mockup): elevated SOL chart, opponents
// in a row, the racetrack table with the pot (board prices live in the chart header), then the
// private hero panel and the action buttons. Fixed 1600×1000 stage, scaled to fit.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { changePct, pctStr, priceStr, usdc } from "@/game/format";
import type { PriceTape } from "@/game/priceTape";
import type { CardBack, TableTheme } from "@/game/cosmetics";
import { clockwiseFrom } from "@/game/table";
import type { ActionKind, PriceKey, TableView } from "@/game/types";
import { AnimatedNumber, Countdown } from "../primitives";
import { ease } from "../motion";
import { CHART, POT, STAGE, STAGE_LIFT, TABLE } from "./geometry";
import { HeroPanel, XpToast, type Preselect, type XpInfo } from "./HeroPanel";
import { MarketChart, type ChartMode, type ChartPin } from "./MarketChart";
import { BetSpot, ChipPile, DealerDisc, PayoutFlights, SeatPod, isSettled } from "./Seat";
import { MobileTable } from "./MobileTable";
import { Announcer, Signs } from "./Signs";
import { useCompact } from "./useCompact";
import { useTableFx } from "./useTableFx";
import { WinBurst } from "./WinBurst";

export interface TableSceneProps {
  view: TableView;
  tape: PriceTape;
  frozenAt?: number;
  pendingAction?: ActionKind | null;
  onAct?: (a: ActionKind) => void;
  onSitBack?: () => void;
  /** Fit inside the parent instead of the viewport (design galleries). */
  contained?: boolean;
  xp?: XpInfo | null;
  reward?: { lines: { label: string; xp: number; private?: boolean }[]; levelUp: number | null } | null;
  emotes?: Record<number, string | null>;
  peekMode?: boolean;
  /** The viewer's equipped back, drawn on their own cards only. */
  cardBack?: CardBack;
  tableTheme?: TableTheme;
  /** Live banners. Fixed over the desktop stage; in the flow on a phone. */
  overlay?: React.ReactNode;
  /** Tutorial: only this action is on (buttons and keys). */
  guided?: { only: ActionKind | null };
  /** Layers over the chart and felt (win effects). */
  effects?: React.ReactNode;
  /** Phone only: a control in the bottom dock, shown between your hands (Withdraw to my wallet). */
  dockAction?: React.ReactNode;
  /** Cash Out: lock (or hold) with your next action this street. */
  onCashOut?: (on: boolean) => void;
}

export function TableScene({ view, tape, frozenAt, pendingAction = null, onAct, onSitBack, contained, xp, reward, emotes, peekMode, cardBack, tableTheme = "emerald", overlay, guided, effects, dockAction, onCashOut }: TableSceneProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  /** Stage units of free space beside the 1600-wide stage; the table stretches into it. */
  const [extra, setExtra] = useState(0);
  const [preselect, setPreselect] = useState<Preselect>(null);
  const { signs } = useTableFx(view, tape, frozenAt);
  const compact = useCompact() && !contained;

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const sc = Math.min(r.width / STAGE.w, r.height / STAGE.h);
      setScale(sc);
      setExtra(Math.max(0, r.width / sc - STAGE.w));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [compact]);

  // Pre-selected actions fire when the turn arrives.
  useEffect(() => {
    if (!preselect || !view.heroLegal || view.actor !== view.heroSeat || pendingAction) return;
    const l = view.heroLegal;
    if (preselect === "check" && !l.check) {
      setPreselect(null);
      return;
    }
    onAct?.(l.check ? "check" : "fold");
    setPreselect(null);
  }, [preselect, view.heroLegal, view.actor, view.heroSeat, pendingAction, onAct]);
  useEffect(() => setPreselect(null), [view.street, view.handNumber]);

  // Keyboard: F / C / R.
  useEffect(() => {
    if (!onAct) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
      const l = view.heroLegal;
      if (!l || view.actor !== view.heroSeat || pendingAction) return;
      const k = e.key.toLowerCase();
      const a: ActionKind | null = k === "f" ? "fold" : k === "c" ? (l.call !== null ? "call" : "check") : k === "r" && (l.bet !== null || l.raise !== null) ? (l.bet !== null ? "bet" : "raise") : null;
      if (!a || (guided && guided.only !== a)) return;
      e.preventDefault();
      onAct(a);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view.heroLegal, view.actor, view.heroSeat, pendingAction, onAct, guided]);

  const dealOrder = useMemo(() => {
    const inHand = view.seats.filter((s) => s?.inHand).map((s) => s!.seat);
    return inHand.length ? clockwiseFrom(inHand, view.button) : [];
  }, [view.seats, view.button]);

  const pins = useMemo<ChartPin[]>(() => {
    const out: ChartPin[] = [];
    const L: Record<PriceKey, string> = { p0: "OPEN", p1: "FLOP", p2: "TURN", p3: "CLOSE" };
    for (const k of ["p0", "p1", "p2", "p3"] as PriceKey[]) {
      const p = view.prices[k];
      if (p) out.push({ key: `${view.handNumber}-${k}`, label: L[k], price: p.price, at: p.at, close: k === "p3" });
    }
    // Your own Cash Out only, once the chain shows it (view.heroCashOut is null for anyone else).
    const lock = view.heroCashOut?.locked;
    const at = lock ? view.prices[lock.street === "flop" ? "p1" : "p2"] : null;
    if (lock && at) out.push({ key: `${view.handNumber}-lock`, label: "YOU LOCKED", price: lock.price, at: at.at, locked: true });
    return out;
  }, [view.prices, view.handNumber, view.heroCashOut?.locked]);

  const mode: ChartMode =
    view.stage === "void" ? "void" : view.prices.p3 ? "frozen" : view.stage === "window" ? "window" : view.stage === "waiting" ? "idle" : "running";
  const settled = isSettled(view);

  if (compact)
    return (
      <>
        <MobileTable
          view={view}
          tape={tape}
          frozenAt={frozenAt}
          pendingAction={pendingAction}
          onAct={onAct}
          onSitBack={onSitBack}
          onCashOut={onCashOut}
          preselect={preselect}
          setPreselect={setPreselect}
          signs={signs}
          pins={pins}
          mode={mode}
          reward={reward}
          emotes={emotes}
          peekMode={peekMode}
          cardBack={cardBack}
          overlay={overlay}
          guided={guided}
          dockAction={dockAction}
          effects={
            <>
              {effects}
              <WinBurst view={view} frozen={frozenAt !== undefined} />
            </>
          }
        />
        <Announcer view={view} />
      </>
    );

  return (
    <div ref={wrapRef} className={`stage-wrap casino ${contained ? "is-contained" : ""}`}>
      <div className="lights" aria-hidden>
        <CornerLights />
      </div>
      <div className={`stage stage-${view.stage}`} style={{ width: STAGE.w, height: STAGE.h, transform: `translate(-50%, -50%) scale(${scale}) translateY(${-STAGE_LIFT}px)` }}>

        {/* the board: SOL chart */}
        <div className="chart-slot" style={{ left: CHART.x, top: CHART.y, width: CHART.w, height: CHART.h }}>
          <MarketChart view={view} tape={tape} pins={pins} mode={mode} frozenAt={frozenAt} />
        </div>

        {/* the table */}
        <div
          className="table-wrap"
          style={{ left: TABLE.x - Math.min(extra, 320) / 2 - 40, top: TABLE.y, width: TABLE.w + Math.min(extra, 320) + 80, height: TABLE.h }}
        >
          <FeltFilter theme={tableTheme} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={`table-img felt-${tableTheme}`} src={tableTheme === "emerald" ? "/table/racetrack-bluffex.webp" : "/table/racetrack.png"} alt="" draggable={false} />
        </div>

        {/* pot */}
        <div className={`pot ${settled ? "is-paid" : ""} ${view.totalPot === 0 ? "is-empty" : ""}`} style={{ left: POT.x, top: POT.y }}>
          <ChipPile amount={Math.max(view.pot, 1_000_000)} max={4} />
          <span className="pot-label">POT</span>
          <AnimatedNumber className="pot-amt" value={view.totalPot} delay={0.2} />
        </div>

        {view.seats.map((s) => s && <BetSpot key={`bet-${s.seat}`} seat={s} view={view} />)}
        {view.seats.map(
          (s) => s && <SeatPod key={`pod-${s.seat}`} seat={s} view={view} frozenAt={frozenAt} emote={emotes?.[s.seat] ?? null} dealIndex={Math.max(0, dealOrder.indexOf(s.seat))} />,
        )}
        {view.handNumber > 0 && view.stage !== "waiting" && <DealerDisc view={view} />}
        <PayoutFlights view={view} />

        <HeroPanel
          view={view}
          tape={tape}
          frozenAt={frozenAt}
          pendingAction={pendingAction}
          onAct={onAct}
          onSitBack={onSitBack}
          onCashOut={onCashOut}
          preselect={preselect}
          setPreselect={setPreselect}
          xp={xp}
          peekMode={peekMode}
          cardBack={cardBack}
          guided={guided}
        />
        {effects}
        <WinBurst view={view} frozen={frozenAt !== undefined} />

        <Signs signs={signs} view={view} />
        <AnimatePresence>
          {view.stage === "waiting" && view.nextHandAt && (
            <motion.div key="next" className="nexthand" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} style={{ left: POT.x, top: POT.y }}>
              Next hand in{" "}
              <b className="mono">
                <Countdown until={view.nextHandAt} frozenAt={frozenAt} />
              </b>
            </motion.div>
          )}
        </AnimatePresence>
        {reward && <XpToast lines={reward.lines} levelUp={reward.levelUp} />}
        {view.heroSeat !== null && view.seats[view.heroSeat] && emotes?.[view.heroSeat] && (
          <motion.span key={emotes[view.heroSeat]} className="hero-emote" initial={{ opacity: 0, y: 10, scale: 0.4 }} animate={{ opacity: 1, y: -30, scale: 1.2 }} transition={{ duration: 0.45, ease }}>
            {emotes[view.heroSeat]}
          </motion.span>
        )}
      </div>
      <Announcer view={view} />
      {overlay}
    </div>
  );
}

/**
 * Two spotlights hung in the upper corners of the room, each throwing a cone of light down
 * onto its half of the felt where it lands in a soft pool. Drawn in a 0–100 box stretched over
 * the whole room, so the beams always run from the corners to the table at any window size.
 */
function CornerLights() {
  const side = (id: "l" | "r") => {
    const x = (v: number) => (id === "l" ? v : 100 - v);
    const pts = (p: [number, number][]) => p.map(([px, py]) => `${x(px)},${py}`).join(" ");
    return (
      <g key={id}>
        <defs>
          <linearGradient id={`beam-${id}`} gradientUnits="userSpaceOnUse" x1={x(2)} y1={0} x2={x(36)} y2={74}>
            <stop offset="0" className="lamp-stop" stopOpacity="0.26" />
            <stop offset="0.35" className="lamp-stop" stopOpacity="0.12" />
            <stop offset="0.8" className="lamp-stop" stopOpacity="0.05" />
            <stop offset="1" className="lamp-stop" stopOpacity="0" />
          </linearGradient>
          <radialGradient id={`pool-${id}`}>
            <stop offset="0" className="lamp-stop" stopOpacity="0.16" />
            <stop offset="0.55" className="lamp-stop" stopOpacity="0.05" />
            <stop offset="1" className="lamp-stop" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* the wide cone, then a brighter core down its middle */}
        <polygon className="beam" points={pts([[0, -2], [6, -2], [52, 66], [20, 80]])} fill={`url(#beam-${id})`} />
        <polygon className="beam" points={pts([[1, -2], [4, -2], [42, 70], [30, 74]])} fill={`url(#beam-${id})`} />
        {/* where it lands on the felt */}
        <ellipse className="pool" cx={x(34)} cy={68} rx={17} ry={9} fill={`url(#pool-${id})`} />
        {/* the lamp itself, glowing in the corner */}
        <ellipse className="lamp-head" cx={x(2)} cy={0} rx={7} ry={5} fill={`url(#pool-${id})`} />
      </g>
    );
  };
  return (
    <svg className="corner-lights" viewBox="0 0 100 100" preserveAspectRatio="none">
      {side("l")}
      {side("r")}
    </svg>
  );
}

/**
 * The default table is the Bluffex indigo felt (racetrack-bluffex.webp, recoloured from
 * racetrack.png). The other themes recolour the green felt of racetrack.png, as multiples of
 * its green channel.
 */
const FELT_RGB: Partial<Record<TableTheme, [number, number, number]>> = {
  burgundy: [1.5, 0.2, 0.4],
  midnight: [0.22, 0.5, 1.45],
};

/**
 * Recolours only the green parts of the table image. The mask is how much greener a
 * pixel is than it is red, so the gold trim and the black leather keep their colour.
 */
function FeltFilter({ theme }: { theme: TableTheme }) {
  const rgb = FELT_RGB[theme];
  if (!rgb) return null;
  const [r, g, b] = rgb;
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
      <filter id={`felt-${theme}`} x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
        <feColorMatrix in="SourceGraphic" values={`0 ${r} 0 0 0  0 ${g} 0 0 0  0 ${b} 0 0 0  -14 14 0 0 -0.35`} result="felt" />
        <feComposite in="felt" in2="SourceGraphic" operator="atop" />
      </filter>
    </svg>
  );
}
