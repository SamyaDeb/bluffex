// Build a HandOutcome for the viewer from a settled TableView plus their own cards.
// Runs on the viewer's client only.
import type { HandOutcome } from "./progression";
import type { TableView } from "./types";

export function outcomeFromView(v: TableView, endPrice: number | null, firstOfDay: boolean): HandOutcome | null {
  if (!v.result || v.heroSeat === null) return null;
  const me = v.seats[v.heroSeat];
  if (!me || !me.inHand) return null;
  const r = v.result;
  const won = r.winners.includes(v.heroSeat);
  const revealedScores = v.seats.filter((s) => s?.revealed && s.scorePct !== null && !s.isHero).map((s) => s!);
  // Best public showdown score in raw units (net × (P3 − P0)), for the private "good fold" check.
  const p0 = v.prices.p0?.price ?? null;
  const p3 = v.prices.p3?.price ?? null;
  const best =
    p0 !== null && p3 !== null && revealedScores.length
      ? Math.max(...revealedScores.map((s) => (s.revealed![0] + s.revealed![1]) * (p3 - p0)))
      : null;
  return {
    handId: `${v.id}-${v.handNumber}`,
    played: me.status !== "sittingOut",
    heroCards: v.heroCards,
    heroFolded: me.status === "folded",
    won,
    wonAtShowdown: won && (r.kind === "showdown" || r.kind === "split"),
    foldWin: r.kind === "foldWin",
    split: r.kind === "split" && won,
    netBase: me.net ?? 0,
    potBase: r.pot,
    timedOut: me.last?.kind === "timeout-fold" || me.last?.kind === "timeout-check",
    void: r.kind === "void",
    prices: { p0, p1: v.prices.p1?.price ?? null, p2: v.prices.p2?.price ?? null, p3 },
    endPrice: p3 ?? endPrice,
    bestShowdownScore: best,
    firstOfDay,
    vsHumans: v.seats.some((s) => s && !s.isHero && !s.isBot && s.inHand),
  };
}
