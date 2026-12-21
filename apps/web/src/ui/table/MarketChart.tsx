"use client";
// The board. An outer frame holds a header row (SOL-USDC with the live price and change
// since OPEN, then the OPEN → FLOP → TURN → CLOSE timeline whose rail fills over time
// to the panel's edge) above an inner bordered box with the live SOL line against the
// OPEN baseline. The captured board prices are shown here, not on the felt. Display
// only; results always come from the captured prices.
import { useEffect, useRef, useState } from "react";
import { boardSourceLabel } from "@/game/boardSource";
import { changePct, pctStr, priceStr } from "@/game/format";
import type { PriceTape } from "@/game/priceTape";
import type { TableView } from "@/game/types";
import { useNow } from "../primitives";
import { playCrossTick } from "../sound";
import { useReduced } from "../useReduced";
import { chartFrame, crossOpen, priceDecimals } from "./chartScale";

export interface ChartPin {
  key: string;
  label: string;
  price: number;
  at: number;
  close?: boolean;
  /** The viewer's own Cash Out: a level line at the price they locked (never anyone else's). */
  locked?: boolean;
}

export type ChartMode = "idle" | "running" | "window" | "frozen" | "void";

const AXIS_W = 92;
const PAD_L = 14;
const PAD_T = 30;
const PAD_B = 26;

const COL = {
  up: "#3ee0a1",
  down: "#f85787",
  line: "#ffffff",
  pre: "rgba(220, 214, 255, 0.36)",
  grid: "rgba(200, 190, 255, 0.05)",
  axis: "rgba(225, 220, 255, 0.45)",
  gold: "#ec6bff",
  goldHi: "#f3b6ff",
  cream: "#ffffff",
  text: "#ffffff",
  ink: "#0b0418",
};

export function MarketChart({
  view,
  tape,
  pins,
  mode,
  frozenAt,
}: {
  view: TableView;
  tape: PriceTape;
  pins: ChartPin[];
  mode: ChartMode;
  frozenAt?: number;
}) {
  const p0 = view.prices.p0;
  const live = useLatest(tape, frozenAt);
  const shown = view.prices.p3?.price ?? live;
  const ch = shown !== null && p0 ? changePct(shown, p0.price) : null;
  const win = view.stage === "window" && view.window ? view.window : null;
  const { priceNote } = boardSourceLabel(view.boardSource);
  const cross = useOpenCross(tape, p0, mode, frozenAt);
  return (
    // Outer frame (leather lip, gold bevel, emerald band with gems) → panel with the header row → inner chart box.
    <div className={`mchart-rail mchart-rail-${mode}`}>
      <div className="mchart-band">
        {["t1", "t2", "b1", "b2", "l", "r"].map((g) => (
          <span key={g} className={`mchart-gem mchart-gem-${g}`} aria-hidden>
            <i />
          </span>
        ))}
        <div className={`mchart mchart-${mode}`}>
          <div className="mchart-head">
            <div className="mchart-quote">
              <SolMark />
              <span className="mchart-pair">SOL-USDC</span>
              <span className="mchart-price">
                {shown !== null ? `$${priceStr(shown)}` : "—"}
              </span>
              {ch !== null && (
                <span
                  className={`mchart-ch ${ch > 0 ? "up" : ch < 0 ? "down" : ""}`}
                >
                  {ch > 0 ? "+" : ch < 0 ? "−" : ""}
                  {pctStr(Math.abs(ch), 2).replace(/^\+/, "")}
                </span>
              )}
              {priceNote && <span className="mchart-note">{priceNote}</span>}
            </div>
            <Track view={view} frozenAt={frozenAt} />
          </div>
          <div className={`mchart-plot ${cross > 0 ? "is-cross-up" : cross < 0 ? "is-cross-down" : ""}`} data-cross={cross || undefined}>
            {mode === "void" && (
              <span className="mchart-void">Feed missed · hand void</span>
            )}
            <ChartCanvas
              tape={tape}
              p0={p0}
              pins={pins}
              mode={mode}
              windowEndsAt={win?.endsAt ?? null}
              windowLabel={
                win ? (win.label === "RIVER" ? "CLOSE" : win.label) : null
              }
              frozenAt={frozenAt}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The live price crossing OPEN while the hand runs: a short glow on the chart (none under
 * reduced motion) and, if the player turned it on, a soft tick. Display only; it reads the
 * same feed the chart draws and the OPEN price the chain captured.
 */
function useOpenCross(tape: PriceTape, p0: { price: number; at: number } | null, mode: ChartMode, frozenAt?: number): -1 | 0 | 1 {
  const [glow, setGlow] = useState<-1 | 0 | 1>(0);
  const reduce = useReduced();
  const price = p0?.price ?? null, at = p0?.at ?? null;
  useEffect(() => {
    setGlow(0);
    if (frozenAt !== undefined || price === null || at === null || (mode !== "running" && mode !== "window")) return;
    let side: -1 | 0 | 1 = 0, seen = 0, off: ReturnType<typeof setTimeout> | undefined;
    const id = setInterval(() => {
      const t = tape.last();
      if (!t || t.t === seen || t.t < at) return;
      seen = t.t;
      const r = crossOpen(side, t.price, price);
      side = r.side;
      if (!r.crossed) return;
      playCrossTick();
      if (reduce) return;
      setGlow(r.crossed);
      clearTimeout(off);
      off = setTimeout(() => setGlow(0), 700);
    }, 100);
    return () => {
      clearInterval(id);
      clearTimeout(off);
    };
  }, [tape, price, at, mode, frozenAt, reduce]);
  return glow;
}

/** Solana mark: three slanted bars in the brand gradient, on a dark disc. */
function SolMark() {
  return (
    <svg className="mchart-sol" viewBox="0 0 40 40" aria-hidden>
      <defs>
        <linearGradient id="solg" x1="8" y1="31" x2="32" y2="9" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#9945ff" />
          <stop offset="0.55" stopColor="#5f8fea" />
          <stop offset="1" stopColor="#19fb9b" />
        </linearGradient>
      </defs>
      <circle cx="20" cy="20" r="20" fill="#0a0f0c" />
      <g fill="url(#solg)">
        <path d="M13.2 12h16.6l-3 3.2H10.2z" />
        <path d="M10.2 18.4h16.6l3 3.2H13.2z" />
        <path d="M13.2 24.8h16.6l-3 3.2H10.2z" />
      </g>
    </svg>
  );
}

const STEPS: { key: "p0" | "p1" | "p2" | "p3"; label: string }[] = [
  { key: "p0", label: "OPEN" },
  { key: "p1", label: "FLOP" },
  { key: "p2", label: "TURN" },
  { key: "p3", label: "CLOSE" },
];

/**
 * The hand's timeline from OPEN to CLOSE: four captures sitting on one rail, with a
 * fill that grows over time. It reaches a capture when that price is captured, creeps
 * toward the next one while its capture window runs, and fills the rail at CLOSE.
 */
function Track({ view, frozenAt }: { view: TableView; frozenAt?: number }) {
  const now = useNow(frozenAt, 50);
  const p0 = view.prices.p0?.price ?? null;
  // node i sits at i/4 of the rail; CLOSE also lights the last quarter.
  let done = -1;
  STEPS.forEach((st, i) => {
    if (view.prices[st.key]) done = i;
  });
  let fill = done === 3 ? 1 : Math.max(0, done) / 4;
  const w = view.stage === "window" ? view.window : null;
  const wi = w ? STEPS.findIndex((st) => st.key === w.key) : -1;
  if (w && wi > 0 && !view.prices[w.key]) {
    const f = Math.max(0, Math.min(1, (now - w.startsAt) / Math.max(1, w.endsAt - w.startsAt)));
    fill = (wi - 1 + f) / 4;
  }
  return (
    <div className="mtrack">
      <ol className="msteps" aria-label="Board captures">
        {STEPS.map((st, i) => {
          const cap = view.prices[st.key];
          const active = !cap && wi === i;
          const ch =
            cap && p0 !== null && st.key !== "p0"
              ? changePct(cap.price, p0)
              : null;
          const left = active ? Math.max(0, (w!.endsAt - now) / 1000) : 0;
          const val = cap
            ? ch === null
              ? `$${priceStr(cap.price)}`
              : `${ch > 0 ? "+" : ch < 0 ? "−" : ""}${pctStr(Math.abs(ch), 2).replace(/^\+/, "")}`
            : active
              ? `${left.toFixed(1)}s`
              : "";
          return (
            <li
              key={st.key}
              className={`mstep ${cap ? "is-done" : ""} ${active ? "is-active" : ""} ${st.key === "p3" ? "is-close" : ""}`}
            >
              <i aria-hidden />
              <b>{st.label}</b>
              {val && (
                <span
                  className={`mono ${ch === null ? "" : ch > 0 ? "up" : ch < 0 ? "down" : ""}`}
                >
                  {val}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <span className={`mtrack-rail ${done === 3 ? "is-closed" : ""}`} aria-hidden>
        <span style={{ width: `${fill * 100}%` }} />
      </span>
    </div>
  );
}

function useLatest(tape: PriceTape, frozenAt?: number) {
  const [p, setP] = useState(
    () =>
      (frozenAt !== undefined
        ? tape.at(frozenAt)?.price
        : tape.last()?.price) ?? null,
  );
  useEffect(() => {
    if (frozenAt !== undefined) {
      setP(tape.at(frozenAt)?.price ?? null);
      return;
    }
    const id = setInterval(() => setP(tape.last()?.price ?? null), 200);
    return () => clearInterval(id);
  }, [tape, frozenAt]);
  return p;
}

function ChartCanvas({
  tape,
  p0,
  pins,
  mode,
  windowEndsAt,
  windowLabel,
  frozenAt,
}: {
  tape: PriceTape;
  p0: { price: number; at: number } | null;
  pins: ChartPin[];
  mode: ChartMode;
  windowEndsAt: number | null;
  windowLabel: string | null;
  frozenAt?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const props = useRef({ p0, pins, mode, windowEndsAt, windowLabel, frozenAt });
  props.current = { p0, pins, mode, windowEndsAt, windowLabel, frozenAt };

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const isStatic = frozenAt !== undefined;
    const dom = { l: 0, r: 0, c: 0, half: 0, init: false };
    // The drawn head eases toward each new feed price, so the line glides between
    // updates instead of jumping. Its colour and price tag use the real last price.
    const glide = { price: 0, at: 0, init: false };
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const css = getComputedStyle(document.documentElement);
    const mono = css.getPropertyValue("--font-mono").trim() || "monospace";
    const ui = css.getPropertyValue("--font-ui").trim() || "sans-serif";
    let W = 0;
    let H = 0;

    const size = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // The stage is CSS-scaled; draw in stage units at the real pixel density.
      W = canvas.offsetWidth;
      H = canvas.offsetHeight;
      const scale = (r.width / Math.max(1, W)) * dpr;
      canvas.width = Math.max(1, Math.round(W * scale));
      canvas.height = Math.max(1, Math.round(H * scale));
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    };

    const pill = (
      x: number,
      y: number,
      text: string,
      bg: string,
      fg: string,
      font: string,
      align: "left" | "center" = "left",
    ) => {
      ctx.font = font;
      const w = ctx.measureText(text).width + 14;
      const lx = align === "center" ? x - w / 2 : x;
      ctx.fillStyle = bg;
      roundRect(ctx, lx, y - 10, w, 20, 5);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, lx + 7, y + 0.5);
      return w;
    };

    const dot = (x: number, y: number, close: boolean) => {
      ctx.fillStyle = close ? COL.gold : COL.cream;
      ctx.strokeStyle = COL.ink;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    };

    const draw = () => {
      const { p0, pins, mode, windowEndsAt, windowLabel, frozenAt } =
        props.current;
      const now = frozenAt ?? Date.now();
      const closePin = pins.find((p) => p.close);
      const end =
        closePin && mode !== "running" && mode !== "window" ? closePin.at : now;
      const all = tape.all();
      const frame = chartFrame({
        now,
        end,
        p0,
        pins,
        closeAt: closePin?.at ?? null,
        windowEndsAt: mode === "window" ? windowEndsAt : null,
        ticks: all,
      });
      const { tl, tr } = frame;
      const ticks = all.filter((t) => t.t >= tl - 1000 && t.t <= end);
      const last = ticks[ticks.length - 1];
      const snap = isStatic || !dom.init || reduced.matches;
      // Ease per elapsed time, so the feel is the same at any frame rate.
      const dt = Math.min(250, Math.max(0, now - (glide.at || now)));
      const k = (ms: number) => (snap ? 1 : 1 - Math.exp(-dt / ms));
      dom.l += (tl - dom.l) * k(140);
      dom.r += (tr - dom.r) * k(140);
      dom.c += (frame.center - dom.c) * k(160);
      // Widen fast so the price never leaves the box; narrow slowly so it does not pump.
      dom.half += (frame.half - dom.half) * k(frame.half > dom.half ? 90 : 600);
      dom.init = true;
      if (last) {
        if (!glide.init || snap || end !== now) glide.price = last.price;
        else glide.price += (last.price - glide.price) * k(120);
        glide.init = true;
      }
      glide.at = now;

      const x0 = PAD_L;
      const x1 = W - AXIS_W;
      const y0 = PAD_T;
      const y1 = H - PAD_B;
      const X = (t: number) => x0 + ((t - dom.l) / (dom.r - dom.l)) * (x1 - x0);
      const Y = (v: number) =>
        (y0 + y1) / 2 - ((v - dom.c) / dom.half) * ((y1 - y0) / 2);

      ctx.clearRect(0, 0, W, H);

      // grid + price axis (right)
      const step = niceStep((dom.half * 2) / 6);
      const dec = priceDecimals(step);
      const lo = dom.c - dom.half;
      const hi = dom.c + dom.half;
      ctx.font = `500 12px ${mono}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
        const y = Y(v);
        if (y < y0 - 1 || y > y1 + 1) continue;
        ctx.strokeStyle = COL.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x0, Math.round(y) + 0.5);
        ctx.lineTo(x1, Math.round(y) + 0.5);
        ctx.stroke();
        // skip numbers hidden under the OPEN / live-price tags
        const tagged = [
          p0 ? Y(p0.price) : null,
          last ? Y(last.price) : null,
        ].some((ty) => ty !== null && Math.abs(ty - y) < 16);
        if (tagged) continue;
        ctx.fillStyle = COL.axis;
        ctx.fillText((v / 1e8).toFixed(dec), x1 + 10, y);
      }
      // time grid every 5 s (wider on a narrow chart, so labels never touch), labelled
      // relative to OPEN (or to now before OPEN)
      const ref0 = p0?.at ?? now;
      const px5 = Math.abs(X(ref0 + 5000) - X(ref0));
      const stepMs = 5000 * ([1, 2, 3, 6, 12].find((k) => px5 * k >= 46) ?? 12);
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      for (
        let t = ref0 + Math.ceil((dom.l - ref0) / stepMs) * stepMs;
        t < dom.r;
        t += stepMs
      ) {
        const x = Math.round(X(t)) + 0.5;
        if (x < x0 || x > x1) continue;
        const s = Math.round((t - ref0) / 1000);
        ctx.fillStyle = "rgba(220, 214, 255, 0.32)";
        ctx.fillText(
          p0
            ? s === 0
              ? "OPEN"
              : `${s > 0 ? "+" : ""}${s}s`
            : s === 0
              ? "now"
              : `${s}s`,
          x,
          y1 + 7,
        );
      }

      const dim = mode === "void";
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0 - 8, x1 - x0, y1 - y0 + 16);
      ctx.clip();
      if (dim) ctx.globalAlpha = 0.35;

      // capture zone the price is racing into
      if (windowEndsAt && mode === "window") {
        const a = X(now);
        const b = X(windowEndsAt);
        if (b > a) {
          ctx.fillStyle = "rgba(236, 107, 255, 0.035)";
          ctx.fillRect(a, y0 - 8, b - a, y1 - y0 + 16);
          ctx.strokeStyle = COL.gold;
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(Math.round(b) + 0.5, y0 - 8);
          ctx.lineTo(Math.round(b) + 0.5, y1 + 8);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // price line: muted before OPEN, cream after, with a baseline area fill
      if (ticks.length > 1) {
        const pts = ticks.map((t) => [X(t.t), Y(t.price)] as const);
        if (end === now && end > ticks[ticks.length - 1].t) pts.push([X(end), Y(glide.price)] as const);
        const split = p0 ? ticks.findIndex((t) => t.t >= p0.at) : -1;
        if (p0 && split >= 0) {
          const by = Y(p0.price);
          const seg = pts.slice(Math.max(0, split - 1));
          const fill = (clipTop: number, clipH: number, color: string) => {
            ctx.save();
            ctx.beginPath();
            ctx.rect(x0, clipTop, x1 - x0, clipH);
            ctx.clip();
            ctx.beginPath();
            ctx.moveTo(seg[0][0], by);
            for (const [x, y] of seg) ctx.lineTo(x, y);
            ctx.lineTo(seg[seg.length - 1][0], by);
            ctx.closePath();
            ctx.fillStyle = color;
            ctx.fill();
            ctx.restore();
          };
          fill(y0 - 8, by - y0 + 8, "rgba(62, 224, 161, 0.07)");
          fill(by, y1 - by + 8, "rgba(248, 87, 135, 0.07)");
        }
        const stroke = (from: number, to: number, color: string, w: number) => {
          if (to - from < 1) return;
          ctx.strokeStyle = color;
          ctx.lineWidth = w;
          ctx.lineJoin = "round";
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(pts[from][0], pts[from][1]);
          for (let i = from + 1; i <= to; i++) ctx.lineTo(pts[i][0], pts[i][1]);
          ctx.stroke();
        };
        const n = pts.length - 1;
        if (p0 && split >= 0) {
          stroke(0, Math.max(0, split - 1), COL.pre, 1.5);
          stroke(Math.max(0, split - 1), n, COL.line, 2);
        } else {
          stroke(0, n, p0 ? COL.line : COL.pre, p0 ? 2 : 1.5);
        }
      }

      // OPEN line: the line in the sand
      if (p0) {
        const by = Math.round(Y(p0.price)) + 0.5;
        ctx.strokeStyle = "rgba(236, 107, 255, 0.75)";
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(Math.max(x0, X(p0.at)), by);
        ctx.lineTo(x1, by);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // the viewer's own lock: a level line from its capture to the axis
      for (const pin of pins) {
        if (!pin.locked) continue;
        const ly = Math.round(Y(pin.price)) + 0.5;
        ctx.setLineDash([6, 3]);
        ctx.strokeStyle = "rgba(231, 167, 255, 0.85)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(Math.max(x0, X(pin.at)), ly);
        ctx.lineTo(x1, ly);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // capture hairlines and chips
      for (const pin of pins) {
        if (pin.locked) continue;
        const x = X(pin.at);
        ctx.setLineDash([2, 4]);
        ctx.strokeStyle = pin.close
          ? "rgba(236, 107, 255, 0.6)"
          : "rgba(255, 255, 255, 0.16)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, y0 - 8);
        ctx.lineTo(Math.round(x) + 0.5, y1 + 8);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // live price: dashed line to the axis + pulsing head
      const head = last;
      const closed = !!closePin && end === closePin.at;
      let headY: number | null = null;
      if (head) {
        const live = end === now;
        const hx = X(live ? Math.max(head.t, end) : head.t);
        headY = Y(live ? glide.price : head.price);
        const col = !p0 ? COL.text : head.price >= p0.price ? COL.up : COL.down;
        ctx.setLineDash([2, 4]);
        ctx.strokeStyle = closed ? COL.gold : col;
        ctx.globalAlpha = (dim ? 0.35 : 1) * 0.5;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(hx, Math.round(headY) + 0.5);
        ctx.lineTo(x1, Math.round(headY) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = dim ? 0.35 : 1;
        ctx.fillStyle = closed ? COL.gold : col;
        ctx.beginPath();
        ctx.arc(hx, headY, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const pin of pins) if (!pin.locked) dot(X(pin.at), Y(pin.price), !!pin.close);
      ctx.restore();

      // Each capture labelled beside its dot with the price the chain reported (OPEN, FLOP,
      // TURN, CLOSE). A capture that scrolled out of the short live window loses its label
      // too (it stays in the header track), so labels never pile up at the edge.
      for (const pin of pins) {
        if (pin.locked) {
          const font = `800 10px ${ui}`, text = `${pin.label} ${(pin.price / 1e8).toFixed(dec)}`;
          ctx.font = font;
          const w = ctx.measureText(text).width + 14, py = Y(pin.price);
          if (py >= y0 && py <= y1) pill(x1 - w - 6, Math.max(y0 + 2, py - 14), text, "rgba(231, 167, 255, 0.92)", COL.ink, font);
          continue;
        }
        const x = X(pin.at);
        if (x < x0 || x > x1) continue;
        const py = Y(pin.price);
        const font = `700 10px ${ui}`;
        const text = `${pin.label} ${(pin.price / 1e8).toFixed(dec)}`;
        ctx.font = font;
        const w = ctx.measureText(text).width + 14;
        const lx = Math.min(x1 - w - 2, Math.max(x0 + 2, x - w / 2));
        // above the dot, or below it when the dot is near the top
        const ly = Math.max(y0 + 2, Math.min(y1 - 2, py < y0 + 24 ? py + 16 : py - 16));
        pill(lx, ly, text, pin.close ? "rgba(236, 107, 255, 0.92)" : "rgba(7, 7, 10, 0.86)", pin.close ? COL.ink : COL.cream, font);
      }
      if (windowEndsAt && mode === "window" && windowLabel) {
        const b = X(windowEndsAt);
        if (b > x0 && b < x1) {
          ctx.font = `700 10px ${ui}`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = COL.gold;
          ctx.fillText(windowLabel, Math.min(x1 - 24, b), y0 - 16);
        }
      }
      // axis tags: OPEN (gold) and the live price (green/red)
      let openY: number | null = null;
      if (p0) {
        const oy = Y(p0.price);
        if (oy >= y0 && oy <= y1) {
          openY = oy;
          pill(
            x1 + 4,
            oy,
            (p0.price / 1e8).toFixed(dec),
            "rgba(236, 107, 255, 0.16)",
            COL.goldHi,
            `700 12px ${mono}`,
          );
        } else {
          // The axis is zoomed to the live price and OPEN is off screen: pin a tag to the
          // edge it lies beyond, with the live price's distance from it.
          const above = oy < y0;
          const diff = head ? (head.price - p0.price) / 1e8 : null;
          const text = `${above ? "▲" : "▼"} OPEN ${(p0.price / 1e8).toFixed(dec)}${
            diff === null ? "" : `  ${diff >= 0 ? "+" : "−"}${Math.abs(diff).toFixed(dec)}`
          }`;
          const font = `700 11px ${mono}`;
          ctx.font = font;
          const w = ctx.measureText(text).width + 14;
          pill(
            x1 - w - 8,
            above ? y0 + 6 : y1 - 6,
            text,
            "rgba(30, 10, 40, 0.92)",
            COL.goldHi,
            font,
          );
        }
      }
      if (
        head &&
        headY !== null &&
        (openY === null || Math.abs(headY - openY) > 18)
      ) {
        const col = closed
          ? COL.goldHi
          : !p0
            ? COL.cream
            : head.price >= p0.price
              ? COL.up
              : COL.down;
        pill(
          x1 + 4,
          Math.max(y0, Math.min(y1, headY)),
          (head.price / 1e8).toFixed(dec),
          col,
          COL.ink,
          `800 12px ${mono}`,
        );
      }
    };

    let raf = 0;
    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };
    const ro = new ResizeObserver(() => {
      size();
      draw();
    });
    ro.observe(canvas);
    size();
    if (isStatic) {
      draw();
      document.fonts?.ready.then(() => {
        size();
        draw();
      });
    } else {
      loop();
    }
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [tape, frozenAt]);

  return <canvas ref={ref} className="mchart-canvas" aria-hidden />;
}

function niceStep(raw: number) {
  const e = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / e;
  return (f < 1.5 ? 1 : f < 3 ? 2.5 : f < 7 ? 5 : 10) * e;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
