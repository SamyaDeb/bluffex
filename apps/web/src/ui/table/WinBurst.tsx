"use client";
// Win moments (doc 13 §5, restored in Phase 10 in the casino style):
//   Win, under 5 BB: a gold glow and a ribbon of chips.
//   Big win, 5 to 15 BB: confetti in felt, gold, cream and red.
//   Monster pot, over 15 BB: a gold flash and a coin rain.
// Only the player's own win is celebrated: never a bot's, never another player's, and not
// for spectators. The tier is the only thing the size of the win changes. Timed to start with
// the result sign and end within DWELL.settle. Under reduced motion nothing moves: the glow
// fades in and out, and no pieces are drawn.

import { useEffect, useState } from "react";
import type { TableView } from "@/game/types";
import { DWELL } from "../motion";
import { revealDuration, winTier, type WinTier } from "./useTableFx";
import { useReduced } from "../useReduced";

/** How long each tier plays (ms), all within the settle dwell. */
export const BURST_MS: Record<WinTier, number> = { win: 1400, bigwin: 2000, monster: DWELL.settle };
const PIECES: Record<WinTier, number> = { win: 9, bigwin: 64, monster: 44 };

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

export function WinBurst({ view, frozen }: { view: TableView; frozen?: boolean }) {
  const reduce = useReduced();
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

  if (!on) return null;
  const ms = BURST_MS[on.tier];
  const r = rand(on.key.split("").reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  const n = reduce ? 0 : PIECES[on.tier];
  return (
    <div className={`winfx winfx-${on.tier} ${reduce ? "is-still" : ""}`} style={{ ["--ms" as string]: `${ms}ms` }} aria-hidden data-testid="winfx" data-tier={on.tier}>
      <span className="winfx-glow" />
      {on.tier === "monster" && <span className="winfx-flash" />}
      {Array.from({ length: n }, (_, i) => {
        const style: Record<string, string> = {
          "--x": `${(r() * 100).toFixed(1)}%`,
          "--dx": `${((r() - 0.5) * 30).toFixed(1)}vw`,
          "--rot": `${Math.round((r() - 0.5) * 1080)}deg`,
          "--d": `${Math.round(r() * ms * 0.35)}ms`,
          "--s": (0.7 + r() * 0.6).toFixed(2),
          "--i": String(i),
        };
        const cls = on.tier === "win" ? "winfx-chip" : on.tier === "bigwin" ? `winfx-conf c${i % 4}` : "winfx-coin";
        return <i key={i} className={cls} style={style} />;
      })}
    </div>
  );
}
