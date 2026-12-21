"use client";
// Win moments, built from the landing page's own pieces: its night-blue cloud puffs with the
// pink rim light, its roulette ribbon, its four-point sparkles and the Bluffex eyes.
//   Win, under 5 BB: a puff of clouds blooms around the result and drifts apart, a halo opens
//     and one roulette ribbon sweeps through.
//   Big win, 5 to 15 BB: cloud banks roll in from both bottom corners, two ribbons swoop
//     across, and sparkles twinkle.
//   Monster pot, over 15 BB: a flash, clouds close in from every edge like the landing hero,
//     three ribbons, the eyes open and blink, and sparkles rise.
// Only the player's own win is celebrated: never a bot's, never another player's, and not
// for spectators. The tier is the only thing the size of the win changes. Timed to start with
// the result sign and end within DWELL.settle. Under reduced motion nothing moves: the glow
// fades in and out, and no pieces are drawn.

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { TableView } from "@/game/types";
import { DWELL } from "../motion";
import { revealDuration, winTier, type WinTier } from "./useTableFx";
import { useReduced } from "../useReduced";

/** How long each tier plays (ms), all within the settle dwell. */
export const BURST_MS: Record<WinTier, number> = { win: 1500, bigwin: 2100, monster: DWELL.settle };

interface Burst {
  key: string;
  tier: WinTier;
  delayMs: number;
}

/** The celebration for this result, if any: the player's own win only. */
export function burstFor(view: TableView): Burst | null {
  const r = view.result;
  if (!r || view.heroSeat === null || r.kind === "void" || r.kind === "split") return null;
  if (!r.winners.includes(view.heroSeat)) return null;
  const me = view.seats[view.heroSeat];
  if (!me || me.isBot) return null;
  const tier = winTier(me.net ?? 0, view.bigBlind);
  if (!tier) return null;
  const sd = view.stage === "showdown" ? revealDuration(view) + 0.3 : 0.3;
  return { key: `${view.id}-${view.handNumber}`, tier, delayMs: Math.round(sd * 1000) };
}

/** A small fixed pseudo-random sequence, so the pieces are the same on every render. */
function rand(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

type Css = Record<string, string>;
interface Puff {
  style: Css;
  mirror: boolean;
}

/**
 * A bank of puffs: centres spread over a box (in % of the screen), the biggest at the back.
 * `from` is where the bank rolls in from (vw, vh); `to` is where it drifts as it leaves.
 */
function bank(r: () => number, n: number, box: [number, number, number, number], size: [number, number], from: [number, number], to: [number, number], delay: [number, number], mirror: boolean): Puff[] {
  const [x0, y0, x1, y1] = box;
  const out = Array.from({ length: n }, () => {
    const rad = size[0] + r() * (size[1] - size[0]);
    return {
      rad,
      mirror,
      style: {
        "--x": `${(x0 + r() * (x1 - x0)).toFixed(1)}%`,
        "--y": `${(y0 + r() * (y1 - y0)).toFixed(1)}%`,
        "--r": `${rad.toFixed(1)}vmin`,
        "--fx": `${from[0]}vw`,
        "--fy": `${from[1]}vh`,
        "--tx": `${(to[0] * (0.6 + r() * 0.8)).toFixed(1)}vw`,
        "--ty": `${(to[1] * (0.6 + r() * 0.8)).toFixed(1)}vh`,
        "--d": `${Math.round(delay[0] + r() * (delay[1] - delay[0]))}ms`,
      } as Css,
    };
  });
  return out.sort((a, b) => b.rad - a.rad).map(({ style, mirror }) => ({ style, mirror }));
}

/**
 * Small clouds in a ring around the result, each drifting outwards. A cloud is a cluster of
 * three overlapping puffs, biggest in the middle, as on the landing page.
 */
function ring(r: () => number, n: number): Puff[] {
  const out: (Puff & { rad: number })[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.3 + r() * 0.3;
    const x = Math.cos(a) * (24 + r() * 3), y = Math.sin(a) * (15 + r() * 2);
    const big = 3.6 + r() * 1.6;
    const d = Math.round(r() * 160);
    for (const [ox, oy, k] of [[0, 0, 1], [-1, 0.35, 0.68], [1, 0.4, 0.62]] as const) {
      const rad = big * k;
      out.push({
        rad,
        mirror: Math.cos(a) < 0,
        style: {
          "--x": `calc(var(--cx) + ${x.toFixed(1)}vw * var(--ring) + ${(ox * big * 0.95).toFixed(2)}vmin)`,
          "--y": `calc(var(--cy) + ${y.toFixed(1)}vh * var(--ring) + ${(oy * big).toFixed(2)}vmin)`,
          "--r": `${rad.toFixed(2)}vmin`,
          "--fx": `${(-Math.cos(a) * 10).toFixed(1)}vw`,
          "--fy": `${(-Math.sin(a) * 7).toFixed(1)}vh`,
          "--tx": `${(Math.cos(a) * 6).toFixed(1)}vw`,
          "--ty": `${(Math.sin(a) * 4).toFixed(1)}vh`,
          "--d": `${d}ms`,
        } as Css,
      });
    }
  }
  return out.sort((a, b) => b.rad - a.rad).map(({ style, mirror }) => ({ style, mirror }));
}

/** Four-point sparkles. `rise` makes them float up as they twinkle. */
function sparkles(r: () => number, n: number, box: [number, number, number, number], spread: number): Css[] {
  const [x0, y0, x1, y1] = box;
  return Array.from({ length: n }, () => ({
    "--x": `${(x0 + r() * (x1 - x0)).toFixed(1)}%`,
    "--y": `${(y0 + r() * (y1 - y0)).toFixed(1)}%`,
    "--s": `${(10 + r() * 18).toFixed(0)}px`,
    "--d": `${Math.round(200 + r() * spread)}ms`,
    "--rise": `${(-4 - r() * 10).toFixed(1)}vh`,
  }));
}

/** Ribbon paths, in a 1600×1000 box stretched to the screen. */
const RIBBONS = {
  sweep: "M -80 760 C 300 520, 640 860, 980 640 S 1500 420, 1700 560",
  low: "M -80 880 C 380 640, 700 980, 1060 760 S 1520 600, 1700 700",
  high: "M 1700 240 C 1300 460, 980 160, 640 360 S 120 480, -80 300",
  arc: "M -80 980 C 260 600, 600 820, 820 560 S 1380 240, 1700 420",
} as const;

function Ribbons({ paths, id, warm }: { paths: (keyof typeof RIBBONS)[]; id: string; warm: boolean[] }) {
  return (
    <svg className="winfx-ribbons" viewBox="0 0 1600 1000" preserveAspectRatio="none">
      <defs>
        <linearGradient id={`${id}-hot`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#63133d" />
          <stop offset="0.45" stopColor="#e23953" />
          <stop offset="1" stopColor="#ff9966" />
        </linearGradient>
        <linearGradient id={`${id}-cool`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#4d2598" />
          <stop offset="0.5" stopColor="#b02bee" />
          <stop offset="1" stopColor="#f3b6ff" />
        </linearGradient>
      </defs>
      {paths.map((p, i) => (
        <g key={p} className="winfx-ribbon" style={{ ["--d" as string]: `${i * 160}ms` }}>
          <mask id={`${id}-m${i}`} maskUnits="userSpaceOnUse" x="-200" y="-200" width="2000" height="1400">
            <path className="winfx-ribbon-reveal" d={RIBBONS[p]} pathLength={1} />
          </mask>
          <g mask={`url(#${id}-m${i})`}>
            <path className="winfx-ribbon-edge" d={RIBBONS[p]} />
            <path className="winfx-ribbon-body" d={RIBBONS[p]} stroke={`url(#${id}-${warm[i] ? "hot" : "cool"})`} />
            {/* the roulette pockets: dark bands that run along the ribbon */}
            <path className="winfx-ribbon-pockets" d={RIBBONS[p]} pathLength={1} />
          </g>
        </g>
      ))}
    </svg>
  );
}

function Eyes() {
  return (
    <svg className="winfx-eyes" viewBox="0 0 84 31" aria-hidden>
      <path d="M1 1Q1 20 14 27C23 32 34 31 37 24L30 20Q22 21 21 14ZM83 1Q83 20 70 27C61 32 50 31 47 24L54 20Q62 21 63 14Z" />
    </svg>
  );
}

export function WinBurst({ view, frozen }: { view: TableView; frozen?: boolean }) {
  const reduce = useReduced();
  // React 19 ids hold « and », which break url(#…) references
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [on, setOn] = useState<Burst | null>(null);
  const b = frozen ? null : burstFor(view);
  const key = b?.key ?? null;

  useEffect(() => {
    if (!b) return;
    const start = setTimeout(() => setOn(b), b.delayMs);
    const end = setTimeout(() => setOn(null), b.delayMs + BURST_MS[b.tier]);
    return () => {
      clearTimeout(start);
      clearTimeout(end);
    };
    // the burst is keyed by table and hand: one per win
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // centre the small win on the result banner, wherever the layout put it
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const signs = document.querySelectorAll(".sign");
    const sign = signs[signs.length - 1];
    if (!sign) return;
    const b = sign.getBoundingClientRect();
    if (!b.width) return;
    el.style.setProperty("--cx", `${Math.round(b.left + b.width / 2)}px`);
    el.style.setProperty("--cy", `${Math.round(b.top + b.height / 2)}px`);
  }, [on]);

  if (!on) return null;
  const ms = BURST_MS[on.tier];
  const r = rand(on.key.split("").reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  const t = on.tier;

  let puffs: Puff[] = [];
  let stars: Css[] = [];
  let ribbons: (keyof typeof RIBBONS)[] = [];
  let warm: boolean[] = [];
  if (!reduce) {
    if (t === "win") {
      puffs = ring(r, 6);
      stars = sparkles(r, 8, [32, 44, 68, 74], 400);
      ribbons = ["sweep"];
      warm = [true];
    } else if (t === "bigwin") {
      puffs = [
        ...bank(r, 11, [-10, 86, 16, 114], [7, 15], [-34, 22], [-10, 8], [0, 220], false),
        ...bank(r, 11, [84, 86, 110, 114], [7, 15], [34, 22], [10, 8], [0, 220], true),
      ];
      stars = sparkles(r, 16, [18, 24, 82, 80], 900);
      ribbons = ["low", "high"];
      warm = [true, false];
    } else {
      puffs = [
        ...bank(r, 10, [-8, -10, 108, 8], [8, 15], [0, -28], [0, -12], [80, 300], false),
        ...bank(r, 10, [-8, 90, 108, 110], [8, 16], [0, 28], [0, 12], [80, 300], true),
        ...bank(r, 7, [-10, 10, 10, 90], [8, 14], [-30, 0], [-12, 0], [120, 340], false),
        ...bank(r, 7, [90, 10, 110, 90], [8, 14], [30, 0], [12, 0], [120, 340], true),
      ];
      stars = sparkles(r, 26, [12, 30, 88, 96], 1300);
      ribbons = ["arc", "high", "low"];
      warm = [true, false, true];
    }
  }

  return (
    <div ref={box} className={`winfx winfx-${t} ${reduce ? "is-still" : ""}`} style={{ ["--ms" as string]: `${ms}ms` }} aria-hidden data-testid="winfx" data-tier={t}>
      <span className="winfx-glow" />
      {!reduce && t === "monster" && <span className="winfx-flash" />}
      {!reduce && t === "win" && <span className="winfx-halo" />}
      {ribbons.length > 0 && <Ribbons paths={ribbons} id={`wr${id}`} warm={warm} />}
      {!reduce && t === "monster" && <Eyes />}
      {puffs.map((p, i) => (
        <i key={`p${i}`} className={`winfx-puff ${p.mirror ? "is-mirror" : ""}`} style={p.style} />
      ))}
      {stars.map((s, i) => (
        <i key={`s${i}`} className={`winfx-star ${i % 3 === 0 ? "is-pink" : ""}`} style={s} />
      ))}
    </div>
  );
}
