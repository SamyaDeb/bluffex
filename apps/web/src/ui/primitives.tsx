"use client";
// Neon Pit primitives (doc 13 §2, §4). Every one renders all of its states from props.
import { animate, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { arrow, changePct, direction, handName, pctStr, priceStr, usdc } from "@/game/format";
import type { Card, LastAction } from "@/game/types";
import { T, ease, spring } from "./motion";
import { useReduced } from "./useReduced";

// ---------- Icons (2 px line set) ----------

export type IconName =
  | "fold" | "call" | "raise" | "timer" | "lock" | "bot" | "chart" | "trophy" | "mission"
  | "streak" | "emote" | "settings" | "sound" | "mute" | "play" | "users" | "eye" | "star" | "chest" | "replay" | "back" | "info" | "exit" | "close" | "wallet";

const PATHS: Record<IconName, string> = {
  fold: "M6 6l12 12M18 6L6 18",
  call: "M5 12h14M12 5v14",
  raise: "M12 19V5M5 12l7-7 7 7",
  timer: "M12 8v5l3 2M9 2h6M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16z",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z",
  bot: "M5 8h14v11H5zM12 4v4M9 13h.01M15 13h.01M9 16h6",
  chart: "M3 17l5-6 4 3 4-7 5 4",
  trophy: "M8 4h8v6a4 4 0 0 1-8 0zM5 5h3v3a3 3 0 0 1-3-3zM19 5h-3v3a3 3 0 0 0 3-3zM12 14v4M8 21h8",
  mission: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01",
  streak: "M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-3 2-4 2-7 1.5 1 3 3 3 5 0-3 0-6 0-9z",
  emote: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01",
  settings: "M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
  sound: "M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12",
  mute: "M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6",
  play: "M7 4l13 8-13 8z",
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 3a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  star: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z",
  chest: "M3 10h18v10H3zM3 10a9 5 0 0 1 18 0M10 13h4v3h-4z",
  replay: "M4 4v6h6M4 10a8 8 0 1 1 2 7",
  back: "M15 18l-6-6 6-6",
  exit: "M10 17l-5-5 5-5M5 12h11M14 4h5v16h-5",
  close: "M6 6l12 12M18 6L6 18",
  wallet: "M3 8h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 8l11-4v4M16 14h1",
};

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={`icon ${className ?? ""}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}

// ---------- Holographic position card ----------

export type CardSize = "xl" | "lg" | "md" | "sm" | "mini";

export function PositionCard({
  value,
  size = "lg",
  faceDown = false,
  dim = false,
  highlight = false,
  interactive = false,
  back = "classic",
}: {
  value: Card | null;
  size?: CardSize;
  faceDown?: boolean;
  dim?: boolean;
  highlight?: boolean;
  /** Pointer-follow foil sheen (hero cards). */
  interactive?: boolean;
  back?: string;
}) {
  const reduce = useReduced();
  const ref = useRef<HTMLDivElement>(null);
  const showBack = faceDown || value === null;
  const dir = value === null ? "flat" : direction(value);
  const label = value === null ? "" : value > 0 ? "LONG" : "SHORT";
  const mult = value === null ? "" : `${Math.abs(value)}×`;

  const onMove = (e: React.PointerEvent) => {
    if (!interactive || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    ref.current.style.setProperty("--mx", `${((e.clientX - r.left) / r.width) * 100}%`);
    ref.current.style.setProperty("--my", `${((e.clientY - r.top) / r.height) * 100}%`);
  };

  return (
    <div
      ref={ref}
      onPointerMove={onMove}
      className={`pcard pcard-${size} ${dim ? "is-dim" : ""} ${highlight ? "is-hl" : ""} ${interactive ? "is-interactive" : ""}`}
      aria-label={showBack ? "Hidden card" : `${label} ${mult}`}
    >
      <motion.div
        className="pcard-inner"
        initial={false}
        animate={reduce ? { opacity: 1 } : { rotateY: showBack ? 180 : 0 }}
        transition={{ duration: T.flip, ease }}
      >
        {reduce ? (
          showBack ? <CardBack design={back} /> : <CardFace dir={dir} label={label} mult={mult} />
        ) : (
          <>
            <CardFace dir={dir} label={label} mult={mult} />
            <CardBack flipped design={back} />
          </>
        )}
      </motion.div>
    </div>
  );
}

function CardFace({ dir, label, mult }: { dir: string; label: string; mult: string }) {
  const glyph = dir === "long" ? "▲" : dir === "short" ? "▼" : "●";
  return (
    <div className={`pcard-face face-${dir}`}>
      <span className="pcard-corner">
        <i>{glyph}</i>
        <b>{mult}</b>
      </span>
      <span className="pcard-glyph" aria-hidden>
        {glyph}
      </span>
      <span className="pcard-mult">{mult}</span>
      <span className="pcard-label">{label}</span>
      <span className="pcard-sheen" aria-hidden />
    </div>
  );
}

function CardBack({ flipped, design = "classic" }: { flipped?: boolean; design?: string }) {
  return (
    <div className={`pcard-back back-${design} ${flipped ? "is-flipped" : ""}`}>
      <span className="pcard-emblem">
        <svg viewBox="0 0 40 40" aria-hidden>
          <path d="M6 28 L14 18 L20 23 L27 12 L34 17" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </div>
  );
}

// ---------- Hand badge ----------

export function HandBadge({ net, size = "lg", score }: { net: number; size?: "lg" | "sm"; score?: number | null }) {
  const dir = direction(net);
  return (
    <span className={`hbadge hbadge-${size} hb-${dir}`}>
      <i aria-hidden>{arrow(net)}</i>
      <span>{handName(net)}</span>
      {score !== undefined && score !== null && (
        <b className={`hb-score ${score > 0 ? "long" : score < 0 ? "short" : "flat"}`}>{pctStr(score)}</b>
      )}
    </span>
  );
}

// ---------- Chips ----------

const DENOMS = [
  { v: 25_000_000, cls: "c25" },
  { v: 5_000_000, cls: "c5" },
  { v: 1_000_000, cls: "c1" },
  { v: 500_000, cls: "c05" },
];

export function chipsFor(amount: number, max = 8): string[] {
  const out: string[] = [];
  let rest = amount;
  for (const d of DENOMS) {
    while (rest >= d.v && out.length < max) {
      out.push(d.cls);
      rest -= d.v;
    }
  }
  if (out.length === 0 && amount > 0) out.push("c05");
  return out;
}

export function Chip({ cls = "c1", size = 26 }: { cls?: string; size?: number }) {
  return <span className={`chip ${cls}`} style={{ width: size, height: size }} aria-hidden />;
}

export function ChipStack({ amount, compact = false, showAmount = true }: { amount: number; compact?: boolean; showAmount?: boolean }) {
  const chips = chipsFor(amount, compact ? 5 : 8);
  const size = compact ? 22 : 26;
  return (
    <span className={`chipstack ${compact ? "is-compact" : ""}`}>
      <span className="chipstack-pile" style={{ width: size, height: size + (chips.length - 1) * 4 }}>
        {chips.map((c, i) => (
          <span key={i} className="chipstack-chip" style={{ bottom: i * 4 }}>
            <Chip cls={c} size={size} />
          </span>
        ))}
      </span>
      {showAmount && <span className="chipstack-amt mono">{usdc(amount)}</span>}
    </span>
  );
}

// ---------- Markers ----------

export function DealerButton() {
  return (
    <span className="dealer" aria-label="Dealer button">
      D
    </span>
  );
}

export function BlindTag({ kind }: { kind: "SB" | "BB" }) {
  return <span className={`blindtag blind-${kind.toLowerCase()}`}>{kind === "SB" ? "SB 0.5" : "BB 1"}</span>;
}

export function BotBadge() {
  return (
    <span className="botbadge" title="Bot seat run by the operator">
      <Icon name="bot" size={11} />
      BOT
    </span>
  );
}

export function PrivateLock({ text = "Only you can see this" }: { text?: string }) {
  return (
    <span className="plock">
      <Icon name="lock" size={12} />
      {text}
    </span>
  );
}

export function RankBadge({ level, size = 22 }: { level: number; size?: number }) {
  return (
    <span className="rankbadge" style={{ width: size, height: size * 1.12, fontSize: size * 0.46 }} title={`Level ${level} · ${rankName(level)}`}>
      {level}
    </span>
  );
}

export function rankName(level: number) {
  return level >= 40 ? "Market Maker" : level >= 30 ? "Whale" : level >= 20 ? "Chartist" : level >= 10 ? "Degen" : "Paper Hands";
}

export function actionText(a: LastAction): string {
  switch (a.kind) {
    case "sb":
      return "SMALL BLIND";
    case "bb":
      return "BIG BLIND";
    case "fold":
      return "FOLD";
    case "timeout-fold":
      return "TIMED OUT · FOLD";
    case "check":
      return "CHECK";
    case "timeout-check":
      return "TIMED OUT · CHECK";
    case "call":
      return `CALL ${usdc(a.amount)}`;
    case "bet":
      return `BET ${usdc(a.amount)}`;
    case "raise":
      return `RAISE TO ${usdc(a.amount)}`;
  }
}

export function ActionLabel({ action, pending }: { action: LastAction | null; pending?: boolean }) {
  if (pending) return <span className="alabel is-pending">sending…</span>;
  if (!action) return null;
  const tone =
    action.kind === "fold" || action.kind === "timeout-fold" ? "fold" : action.kind === "bet" || action.kind === "raise" ? "aggr" : "calm";
  return (
    <motion.span
      key={`${action.kind}-${action.amount}`}
      className={`alabel alabel-${tone}`}
      initial={{ scale: 1.8, opacity: 0, y: -8 }}
      animate={{ scale: 1, opacity: 1, y: 0 }}
      transition={spring}
    >
      {actionText(action)}
    </motion.span>
  );
}

// ---------- Price card (the board) ----------

export function PriceCard({
  label,
  price,
  p0,
  isClose,
  active,
  size = "lg",
}: {
  label: string;
  price: number | null;
  p0: number | null;
  isClose?: boolean;
  active?: boolean;
  size?: "lg" | "sm";
}) {
  const reduce = useReduced();
  const revealed = price !== null;
  const ch = price !== null && p0 !== null && label !== "OPEN" ? changePct(price, p0) : null;
  const tone = ch === null ? "" : ch > 0 ? "up" : ch < 0 ? "down" : "";
  return (
    <div className={`pricecard pricecard-${size} ${active ? "is-active" : ""}`}>
      <motion.div className="pricecard-inner" initial={false} animate={reduce ? {} : { rotateY: revealed ? 0 : 180 }} transition={{ duration: T.flip, ease }}>
        <div className={`pricecard-face ${isClose ? "is-close" : ""} ${tone}`} style={reduce && !revealed ? { display: "none" } : undefined}>
          <span className="pc-label">{isClose ? "CLOSE" : label}</span>
          <span className="pc-price mono">{price !== null ? priceStr(price) : ""}</span>
          {ch !== null ? (
            <span className={`pc-delta mono ${tone}`}>
              {ch > 0 ? "▲" : ch < 0 ? "▼" : "●"} {pctStr(ch, 3)}
            </span>
          ) : (
            <span className="pc-delta mono">{label === "OPEN" ? "LOCKED" : ""}</span>
          )}
          <span className="pcard-sheen" aria-hidden />
        </div>
        <div className="pricecard-empty" style={reduce && revealed ? { display: "none" } : undefined}>
          <span className="pc-label">{label}</span>
          <span className="pc-q">?</span>
        </div>
      </motion.div>
    </div>
  );
}

// ---------- Timer ring ----------

export function TimerRing({
  deadline,
  totalMs,
  size = 84,
  stroke = 4,
  frozenAt,
  color,
  children,
}: {
  deadline: number | null;
  totalMs: number;
  size?: number;
  stroke?: number;
  frozenAt?: number;
  color?: string;
  children?: React.ReactNode;
}) {
  const circleRef = useRef<SVGCircleElement>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  useEffect(() => {
    if (deadline === null) return;
    let raf = 0;
    const tick = () => {
      const now = frozenAt ?? Date.now();
      const left = Math.max(0, deadline - now);
      const f = Math.min(1, left / totalMs);
      if (circleRef.current) circleRef.current.style.strokeDashoffset = String(c * (1 - f));
      wrapRef.current?.classList.toggle("is-urgent", left < 2000 && left > 0);
      if (frozenAt === undefined && left > 0) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [deadline, totalMs, c, frozenAt]);
  return (
    <span ref={wrapRef} className="timerring" style={{ width: size, height: size, ["--tc" as string]: color ?? "var(--rim-b)" }}>
      {deadline !== null && (
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
          <circle cx={size / 2} cy={size / 2} r={r} className="tr-track" strokeWidth={stroke} fill="none" />
          <circle
            ref={circleRef}
            cx={size / 2}
            cy={size / 2}
            r={r}
            className="tr-bar"
            strokeWidth={stroke}
            fill="none"
            strokeDasharray={c}
            strokeLinecap="round"
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        </svg>
      )}
      <span className="tr-content">{children}</span>
    </span>
  );
}

export function useNow(frozenAt?: number, intervalMs = 100) {
  const [now, setNow] = useState(() => frozenAt ?? Date.now());
  useEffect(() => {
    if (frozenAt !== undefined) {
      setNow(frozenAt);
      return;
    }
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [frozenAt, intervalMs]);
  return now;
}

export function Countdown({ until, frozenAt }: { until: number; frozenAt?: number }) {
  const now = useNow(frozenAt);
  return <>{Math.max(0, Math.ceil((until - now) / 1000))}</>;
}

// ---------- Animated number (odometer-style count) ----------

export function AnimatedNumber({
  value,
  format = usdc,
  duration = T.chips,
  delay = 0,
  className,
}: {
  value: number;
  format?: (n: number) => string;
  duration?: number;
  delay?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(value);
  useEffect(() => {
    const from = prev.current;
    prev.current = value;
    if (from === value) {
      if (ref.current) ref.current.textContent = format(value);
      return;
    }
    const ctl = animate(from, value, {
      duration,
      delay,
      ease,
      onUpdate: (v) => {
        if (ref.current) ref.current.textContent = format(Math.round(v));
      },
    });
    return () => ctl.stop();
  }, [value, format, duration, delay]);
  return (
    <span ref={ref} className={className}>
      {format(value)}
    </span>
  );
}

// ---------- Hand dial (private meter as a gauge) ----------

export function HandDial({ pct, ready, net, note, bare }: { pct: number | null; ready: boolean; net: number | null; note?: string; bare?: boolean }) {
  const v = ready && pct !== null ? pct : 0;
  const clamped = Math.max(-1, Math.min(1, v / 1.0)); // full deflection at ±1.00%
  const angle = clamped * 90; // −90 (left) … +90 (right)
  const tone = !ready || v === 0 ? "zero" : v > 0 ? "up" : "down";
  const big = Math.abs(v) > 0.6;
  const R = 70;
  const arcLen = Math.PI * R;
  const fill = (Math.abs(clamped) * arcLen) / 2;
  return (
    <div className={`hdial hdial-${tone} ${big ? "is-big" : ""}`} role="meter" aria-valuenow={v} aria-label="Your hand right now">
      <svg viewBox="0 0 180 104" width="180" height="104" aria-hidden>
        <path d={`M ${90 - R} 94 A ${R} ${R} 0 0 1 ${90 + R} 94`} className="hd-track" />
        <path
          d={`M ${90 - R} 94 A ${R} ${R} 0 0 1 ${90 + R} 94`}
          className="hd-fill"
          strokeDasharray={`${fill} ${arcLen}`}
          strokeDashoffset={v >= 0 ? -arcLen / 2 : -(arcLen / 2 - fill)}
        />
        {[-90, -45, 0, 45, 90].map((a) => (
          <line key={a} x1="90" y1="94" x2="90" y2="20" transform={`rotate(${a} 90 94)`} className="hd-tick" strokeDasharray="0 66 8 100" />
        ))}
        <g className="hd-needle-g" style={{ transform: `rotate(${angle}deg)` }}>
          <line x1="90" y1="94" x2="90" y2="34" className="hd-needle" />
        </g>
        <circle cx="90" cy="94" r="7" className="hd-hub" />
        <text x="22" y="102" className="hd-end">▼</text>
        <text x="150" y="102" className="hd-end">▲</text>
      </svg>
      {!bare && <div className="hdial-read">
        {net !== null && <span className={`hdial-hand hb-${direction(net)}`}>{handName(net)}</span>}
        <span className="mono hdial-val">{ready && pct !== null ? pctStr(pct) : "—"}</span>
        <span className="hdial-word">{note ?? (!ready ? "waiting for open" : v > 0 ? "▲ winning" : v < 0 ? "▼ losing" : "● even")}</span>
      </div>}
    </div>
  );
}

/** Kept for the component sheet: the flat meter variant. */
export function PrivateMeter({ pct, ready, note }: { pct: number | null; ready: boolean; note?: string }) {
  const v = ready && pct !== null ? pct : 0;
  const width = Math.min(50, (Math.abs(v) / 1.0) * 50);
  const tone = !ready || v === 0 ? "zero" : v > 0 ? "up" : "down";
  return (
    <div className={`pmeter pmeter-${tone}`} role="meter" aria-valuenow={v} aria-label="Your hand right now">
      <div className="pmeter-track">
        <span className="pmeter-mid" />
        <motion.span className="pmeter-fill" animate={{ width: `${width}%`, left: v >= 0 ? "50%" : `${50 - width}%` }} transition={{ duration: 0.12, ease: "linear" }} />
      </div>
      <div className="pmeter-read">
        <span className="mono pmeter-val">{ready && pct !== null ? pctStr(pct) : "—"}</span>
        <span className="pmeter-word">{note ?? (!ready ? "waiting for open" : v > 0 ? "▲ winning" : v < 0 ? "▼ losing" : "● even")}</span>
      </div>
    </div>
  );
}

// ---------- Level ring around an avatar ----------

export function LevelRing({ progress, size = 78, children }: { progress: number; size?: number; children: React.ReactNode }) {
  const r = (size - 5) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className="levelring" style={{ width: size, height: size }}>
      <svg width={size} height={size} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} className="lr-track" strokeWidth="3" fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          className="lr-bar"
          strokeWidth="3"
          fill="none"
          strokeDasharray={`${c * Math.max(0, Math.min(1, progress))} ${c}`}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      {children}
    </span>
  );
}
