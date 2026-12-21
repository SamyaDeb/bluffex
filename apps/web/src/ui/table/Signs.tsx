"use client";
// Result signs over the table and the screen-reader announcer (polite live region) for turns,
// captures and results. Shared by the desktop stage and the phone layout.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { changePct, pctStr, priceStr, usdc } from "@/game/format";
import type { PriceKey, TableView } from "@/game/types";
import type { Sign } from "./useTableFx";

/** Result banners over the felt (and the private bluff / bad-beat stamps near your panel). */
export function Signs({ signs, view }: { signs: Sign[]; view: TableView }) {
  const p0 = view.prices.p0?.price;
  const p3 = view.prices.p3?.price;
  const move = p0 && p3 ? `CLOSE $${priceStr(p3)} · SOL ${p3 > p0 ? "▲" : p3 < p0 ? "▼" : "●"} ${pctStr(changePct(p3, p0), 3)}` : null;
  return (
    <AnimatePresence>
      {signs.map((s) => (
        <motion.div
          key={s.id}
          className={`sign sign-${s.kind}`}
          style={{ ["--sd" as string]: `${s.delay ?? 0}s` }}
          initial={{ opacity: 0, scale: 0.85, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0, rotate: s.kind === "bluff" ? -6 : 0 }}
          exit={{ opacity: 0, transition: { duration: 0.2 } }}
          transition={{ delay: s.delay, type: "spring", stiffness: 360, damping: 22 }}
          role={s.kind === "intro" ? undefined : "status"}
        >
          <span className="sign-title">{s.title}</span>
          {s.sub && <span className="sign-sub">{s.sub}</span>}
          {(s.kind === "win" || s.kind === "bigwin" || s.kind === "monster" || s.kind === "lose" || s.kind === "split") && move && <span className="sign-move mono">{move}</span>}
          {s.kind !== "intro" && s.kind !== "bluff" && s.kind !== "badbeat" && view.result?.uncalled && <span className="sign-move mono">uncalled {usdc(view.result.uncalled.amount)} returned</span>}
        </motion.div>
      ))}
    </AnimatePresence>
  );
}

/** Screen-reader announcements for turns, captures and results. */
/** The result in words: who won and what you took, for the polite live region. */
export function resultLine(view: TableView): string {
  const r = view.result!;
  if (r.kind === "void") return "Hand void, everyone refunded";
  const name = (seat: number) => (seat === view.heroSeat ? "You" : `${view.seats[seat]?.name ?? `Seat ${seat + 1}`}${view.seats[seat]?.isBot ? " (bot)" : ""}`);
  const who = r.winners.map(name).join(" and ");
  const mine = view.heroSeat !== null ? r.payouts[view.heroSeat] ?? 0 : 0;
  const verb = r.winners.length > 1 ? "split the pot" : r.winners[0] === view.heroSeat ? "win" : "wins";
  return `Hand ${view.handNumber} over: ${who} ${verb}${mine > 0 ? `, you take ${usdc(mine)}` : ""}`;
}

export function Announcer({ view }: { view: TableView }) {
  const [msg, setMsg] = useState("");
  const prev = useRef<TableView | null>(null);
  useEffect(() => {
    const p = prev.current;
    prev.current = view;
    if (!p) return;
    const L: Record<PriceKey, string> = { p0: "Open price", p1: "Flop", p2: "Turn", p3: "Close" };
    for (const k of ["p0", "p1", "p2", "p3"] as PriceKey[]) {
      if (!p.prices[k] && view.prices[k]) {
        const v = view.prices[k]!.price;
        const p0 = view.prices.p0?.price;
        setMsg(`${L[k]} captured at ${priceStr(v)}${p0 && k !== "p0" ? `, ${pctStr(changePct(v, p0), 3)}` : ""}`);
        return;
      }
    }
    if (view.actor === view.heroSeat && p.actor !== view.heroSeat && view.actor !== null) setMsg("Your turn");
    else if (view.result && !p.result) setMsg(resultLine(view));
  }, [view]);
  return (
    <div className="sr-only" aria-live="polite">
      {msg}
    </div>
  );
}
