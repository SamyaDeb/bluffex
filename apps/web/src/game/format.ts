// Display formatting only. The client never computes results; it formats what
// program state (or the dev mock) says.
import type { Card } from "./types";

export const BASE = 1_000_000;
export const PRICE_EXP = -8;
const PRICE_SCALE = 10 ** -PRICE_EXP;

/** Base units → "14.25", "0.5", "6". */
export function usdc(base: number): string {
  const v = base / BASE;
  if (Number.isInteger(v)) return v.toString();
  return v.toFixed(2).replace(/\.?0+$/, "");
}

export function signedUsdc(base: number): string {
  return (base > 0 ? "+" : base < 0 ? "−" : "") + usdc(Math.abs(base));
}

/** Integer price with exponent −8 → number of dollars. */
export function priceNum(p: number): number {
  return p / PRICE_SCALE;
}

export function priceStr(p: number, digits = 2): string {
  return priceNum(p).toFixed(digits);
}

/** % change from p0, e.g. +0.27 */
export function changePct(price: number, p0: number): number {
  return ((price - p0) / p0) * 100;
}

/** Private meter / showdown score in %: net × (price − P0) / P0. */
export function positionPct(net: number, price: number, p0: number): number {
  return net * changePct(price, p0);
}

export function pctStr(pct: number, digits = 2): string {
  const r = Math.round(pct * 10 ** digits) / 10 ** digits;
  if (r === 0) return (0).toFixed(digits) + "%";
  return (r > 0 ? "+" : "−") + Math.abs(r).toFixed(digits) + "%";
}

export type Direction = "long" | "short" | "flat";

export function direction(net: number): Direction {
  return net > 0 ? "long" : net < 0 ? "short" : "flat";
}

export function arrow(net: number): string {
  return net > 0 ? "▲" : net < 0 ? "▼" : "●";
}

export function handName(net: number): string {
  if (net === 0) return "FLAT";
  return `${net > 0 ? "LONG" : "SHORT"} ${Math.abs(net)}×`;
}

export function cardName(c: Card): string {
  return handName(c);
}

/**
 * Live P&L meter in points (Play the Market, Phase B): net × (live − P0) / P0 × 10,000, so a
 * Long 3× on a +4 bp move reads +12. Display only, for the viewer's own hand: the program
 * scores `net × (P3 − P0)` in integers and decides the pot. Null when there is no OPEN yet
 * (or no live price), so the meter shows a dash, never a made-up number.
 */
export function positionPoints(net: number, price: number | null, p0: number | null): number | null {
  if (price === null || p0 === null || !(p0 > 0) || !Number.isFinite(price)) return null;
  const pts = (net * (price - p0) * 10_000) / p0;
  return pts === 0 ? 0 : pts; // no −0
}

/** "+12 pts", "−3.4 pts", "0 pts": one decimal under 10 points, whole points above. */
export function pointsStr(pts: number | null): string {
  if (pts === null) return "—";
  const r = Math.abs(pts) < 10 ? Math.round(pts * 10) / 10 : Math.round(pts);
  if (r === 0) return "0 pts";
  return `${r > 0 ? "+" : "−"}${Math.abs(r)} pts`;
}
