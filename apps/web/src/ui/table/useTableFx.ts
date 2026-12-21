"use client";
// The "juice" director (doc 13 §5): turns table-state changes into sounds, camera
// moves, particle bursts and neon signs. Private moments (bluff, bad beat) are
// computed here from the viewer's own cards and never leave this client.
import { useEffect, useMemo, useRef, useState } from "react";
import { outcomeFromView } from "@/game/outcome";
import { privateFlags } from "@/game/progression";
import type { PriceTape } from "@/game/priceTape";
import type { TableView } from "@/game/types";
import { play, vibrate } from "../sound";

export type WinTier = "win" | "bigwin" | "monster";

export interface Sign {
  id: string;
  kind: "intro" | "win" | "bigwin" | "monster" | "lose" | "nosd" | "split" | "void" | "bluff" | "badbeat";
  title: string;
  sub?: string;
  delay: number;
}

/**
 * Win tiers in big blinds (doc 13 §5): under 5 BB a win, 5 to 15 a big win, over 15 a monster
 * pot. The tier is the only thing the size of a win changes: no reward grows with the bet.
 */
export function winTier(netBase: number, bigBlind = 1_000_000): WinTier | null {
  if (netBase <= 0 || bigBlind <= 0) return null;
  const bb = netBase / bigBlind;
  return bb > 15 ? "monster" : bb >= 5 ? "bigwin" : "win";
}

/** Showdown cards flip one at a time; this is when the last one is up. */
export function revealDuration(v: TableView) {
  const n = v.seats.filter((s) => s?.revealed).length;
  return 0.4 + n * 0.4;
}

export function useTableFx(view: TableView, tape: PriceTape, frozenAt?: number) {
  const isStatic = frozenAt !== undefined;
  const prev = useRef<TableView | null>(null);
  const [signs, setSigns] = useState<Sign[]>([]);

  // ---- derived "result" signs (also used by static frames) ----
  const resultSigns = useMemo<Sign[]>(() => {
    const r = view.result;
    if (!r || !(view.stage === "showdown" || view.stage === "foldWin" || view.stage === "void")) return [];
    const id = `${view.handNumber}`;
    const name = (s: number) => (s === view.heroSeat ? "You" : view.seats[s]?.name ?? `Seat ${s}`);
    const heroIn = view.heroSeat !== null && !!view.seats[view.heroSeat]?.inHand;
    const heroWon = view.heroSeat !== null && r.winners.includes(view.heroSeat);
    const heroNet = view.heroSeat !== null ? view.seats[view.heroSeat]?.net ?? 0 : 0;
    const sd = view.stage === "showdown" ? revealDuration(view) + 0.3 : 0.3;
    const out: Sign[] = [];
    const amt = (b: number) => (b / 1e6).toFixed(2).replace(/\.?0+$/, "");
    if (r.kind === "void") {
      out.push({ id: `${id}-void`, kind: "void", title: "PRICE FEED MISSED", sub: "Hand void · everyone refunded · no rake", delay: 0.2 });
      return out;
    }
    if (r.kind === "split") {
      out.push({ id: `${id}-split`, kind: "split", title: "SPLIT POT", sub: `${r.winners.map(name).join(" · ")} tie`, delay: sd });
    } else if (r.kind === "foldWin") {
      const w = r.winners[0];
      out.push({ id: `${id}-nosd`, kind: heroWon ? tierKind(heroNet, view.bigBlind) : "nosd", title: heroWon ? tierTitle(heroNet, view.bigBlind) : "WON WITHOUT SHOWDOWN", sub: heroWon ? `+${amt(heroNet)} · won without showdown · cards stay hidden` : `${name(w)} takes the pot · cards stay hidden`, delay: sd });
    } else {
      const w = r.winners[0];
      if (heroWon) out.push({ id: `${id}-win`, kind: tierKind(heroNet, view.bigBlind), title: tierTitle(heroNet, view.bigBlind), sub: `+${amt(heroNet)} test USDC`, delay: sd });
      else out.push({ id: `${id}-lose`, kind: heroIn ? "lose" : "nosd", title: `${name(w).toUpperCase()} WINS`, sub: heroIn && heroNet < 0 ? `You −${amt(-heroNet)}` : undefined, delay: sd });
    }
    // Private moments, from the viewer's own cards only.
    const o = outcomeFromView(view, frozenAt !== undefined ? tape.at(frozenAt)?.price ?? null : tape.last()?.price ?? null, false);
    if (o) {
      const f = privateFlags(o);
      if (f.bluffWin) out.push({ id: `${id}-bluff`, kind: "bluff", title: "BLUFF!", sub: "Only you know · +15 XP", delay: sd + 0.5 });
      if (f.badBeat) out.push({ id: `${id}-bb`, kind: "badbeat", title: "BAD BEAT", sub: "You were ahead at the turn", delay: sd + 0.4 });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.result, view.stage, view.handNumber]);

  // ---- live diffs: sounds, fx, intro sign, shake, camera punch ----
  useEffect(() => {
    const p = prev.current;
    prev.current = view;
    if (isStatic || !p) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));

    if (view.handNumber !== p.handNumber && view.stage === "dealing") {
      setSigns((s) => [...s.filter((x) => x.id !== `intro-${view.handNumber}`).slice(-4), { id: `intro-${view.handNumber}`, kind: "intro", title: `HAND #${view.handNumber}`, delay: 0 }]);
      play("neon");
      const n = view.seats.filter((x) => x?.inHand).length * 2;
      for (let i = 0; i < n; i++) later(120 + i * 90, () => play("deal"));
      later(120 + n * 90 + 350, () => play("flip"));
      later(120 + n * 90 + 350, () => vibrate(10));
    }
    if (view.actor !== null && view.actor === view.heroSeat && p.actor !== view.heroSeat) {
      play("turn");
      vibrate(25);
    }
    // a seat acted
    for (const s of view.seats) {
      if (!s) continue;
      const before = p.seats[s.seat];
      if (!s.last || (before?.last?.kind === s.last.kind && before?.last?.amount === s.last.amount)) continue;
      const k = s.last.kind;
      if (k === "fold" || k === "timeout-fold") play("fold");
      else if (k === "check" || k === "timeout-check") play("check");
      else if (k === "bet" || k === "raise") play("chips");
      else if (k === "call") play("chip");
    }
    if (view.stage === "window" && p.stage !== "window") play("riser");
    // captures
    for (const k of ["p0", "p1", "p2", "p3"] as const) {
      if (!p.prices[k] && view.prices[k]) {
        if (k === "p3") {
          play("close");
          vibrate(40);
        } else {
          play("capture");
          vibrate(15);
        }
      }
    }
    // results
    if (view.result && !p.result) {
      const r = view.result;
      if (r.kind === "void") {
        play("void");
      } else {
        const sd = view.stage === "showdown" ? revealDuration(view) : 0;
        const n = view.seats.filter((s) => s?.revealed).length;
        for (let i = 0; i < n; i++) later(400 + i * 400, () => play("flip"));
        later((sd + 0.3) * 1000, () => play("chips"));
        const heroWon = view.heroSeat !== null && r.winners.includes(view.heroSeat);
        const heroNet = view.heroSeat !== null ? view.seats[view.heroSeat]?.net ?? 0 : 0;
        const tier = heroWon ? winTier(heroNet, view.bigBlind) ?? "win" : null;
        later((sd + 0.3) * 1000, () => {
          play(tier === "monster" ? "monster" : tier === "bigwin" ? "bigwin" : "win");
          if (tier) vibrate(tier === "win" ? 30 : [40, 60, 40, 60, 120]);
        });
        if (resultSigns.some((s) => s.kind === "bluff")) later((sd + 0.8) * 1000, () => play("bluff"));
      }
    }
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  // heartbeat during chart windows; ticking in the hero's last 2 seconds
  useEffect(() => {
    if (isStatic || view.stage !== "window") return;
    const id = setInterval(() => play("heartbeat"), 1000);
    return () => clearInterval(id);
  }, [view.stage, isStatic]);
  useEffect(() => {
    if (isStatic || view.actor === null || view.actor !== view.heroSeat || !view.actionDeadline) return;
    const id = setInterval(() => {
      const left = view.actionDeadline! - Date.now();
      if (left < 2000 && left > 0) play("tick");
    }, 500);
    return () => clearInterval(id);
  }, [view.actor, view.heroSeat, view.actionDeadline, isStatic]);

  const allSigns = [...signs.filter((s) => s.kind === "intro" && s.id === `intro-${view.handNumber}` && view.stage === "dealing"), ...resultSigns];
  return { signs: allSigns };
}

function tierKind(net: number, bb?: number): Sign["kind"] {
  return winTier(net, bb) ?? "win";
}
function tierTitle(net: number, bb?: number) {
  const t = winTier(net, bb);
  return t === "monster" ? "MONSTER POT" : t === "bigwin" ? "BIG WIN" : "YOU WIN";
}
