import { describe, expect, it } from "vitest";
import { canCashOut, cashedOutTag, cashOutLabel, lockedPoints, lockedText, lockStreet } from "./cashout";
import { pointsStr } from "./format";
import type { HeroCashOut, SeatView, TableView } from "./types";

const P0 = 15_000_000_000;
const view = (c: HeroCashOut | null, cards: [number, number] | null = [2, 1]): TableView =>
  ({ heroCashOut: c, heroCards: cards, prices: { p0: { price: P0, at: 0 }, p1: null, p2: null, p3: null } }) as unknown as TableView;

describe("Cash Out on the hero's own panel", () => {
  it("offers the toggle on the flop and the turn only, not once locked on an earlier street", () => {
    expect(canCashOut({ street: "turn", price: P0, armed: false, locked: null })).toBe(true);
    expect(canCashOut({ street: null, price: null, armed: false, locked: null })).toBe(false);
    expect(canCashOut({ street: "turn", price: P0, armed: false, locked: { street: "flop", price: P0 } })).toBe(false);
    expect(canCashOut({ street: "turn", price: P0, armed: true, locked: { street: "turn", price: P0 } })).toBe(true);
    expect(canCashOut(null)).toBe(false);
  });
  it("names the street and price, and says it applies to the next action this street", () => {
    const l = cashOutLabel({ street: "turn", price: 15_010_000_000, armed: true, locked: null });
    expect(l.title).toBe("Lock at TURN price 150.10");
    expect(l.hint).toMatch(/next action this street/);
    expect(cashOutLabel({ street: "flop", price: P0, armed: false, locked: null }).hint).toMatch(/next action holds/);
  });
  it("shows LOCKED with the fixed points of a Long 3× locked +4 bp: +12 pts", () => {
    const v = view({ street: null, price: null, armed: false, locked: { street: "turn", price: P0 + 6_000_000 } });
    expect(lockedPoints(v)).toBeCloseTo(12);
    expect(lockedText(v, pointsStr)).toBe("LOCKED +12 pts");
    expect(lockedText(view({ street: "flop", price: P0, armed: true, locked: null }), pointsStr)).toBeNull();
    expect(lockedText(view(null), pointsStr)).toBeNull(); // spectators have no Cash Out
  });
  it("tags a seat only once it revealed", () => {
    const seat = (o: Partial<SeatView>) => ({ revealed: null, cashedOut: null, ...o }) as SeatView;
    expect(cashedOutTag(seat({ revealed: [1, 1], cashedOut: "turn" }))).toBe("cashed out at TURN");
    expect(cashedOutTag(seat({ revealed: null, cashedOut: "turn" }))).toBeNull();
    expect(cashedOutTag(seat({ revealed: [1, 1], cashedOut: null }))).toBeNull();
    expect([lockStreet(0), lockStreet(1), lockStreet(2), lockStreet(undefined)]).toEqual([null, "flop", "turn", null]);
  });
});
