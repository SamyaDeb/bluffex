import { describe, expect, it } from "vitest";
import fixture from "../../../../fixtures/demo-hands.json";
import type { ActionKind, Card, PriceKey, Street } from "@/game/types";
import {
  DEFAULT_CONFIG,
  applyAction,
  earliestLock,
  capturePrice,
  legalActions,
  nextCapture,
  settle,
  startHand,
  voidHand,
  type HandState,
} from "./rules";

type FixtureHand = (typeof fixture.hands)[number];

function replay(fh: FixtureHand) {
  let h: HandState = startHand(DEFAULT_CONFIG, fh.seats, fh.button);
  expect(h.sbSeat).toBe(fh.small_blind_seat);
  expect(h.bbSeat).toBe(fh.big_blind_seat);
  const prices = fh.prices as Record<string, number | null>;
  const streets = fh.streets as Record<string, { seat: number; action: string; add: number; lock?: boolean }[]>;
  // Latest Cash Out choice per seat on the flop and the turn (doc 02).
  const choices: Record<number, [boolean, boolean]> = Object.fromEntries(fh.seats.map((s) => [s, [false, false]]));
  const missed = new Set(((fh as { events?: { street: string }[] }).events ?? []).map((e) => e.street));

  for (const street of ["preflop", "flop", "turn", "river"] as Street[]) {
    const actions = streets[street];
    if (!actions) break;
    expect(h.street).toBe(street);
    for (const a of actions) {
      expect(h.actor, `${fh.id} ${street} actor`).toBe(a.seat);
      if (street === "flop" || street === "turn") choices[a.seat][street === "flop" ? 0 : 1] = !!a.lock;
      else expect(a.lock, `${fh.id}: no lock before the flop or on the river`).toBeUndefined();
      const r = applyAction(h, a.seat, a.action as ActionKind);
      expect(r.add, `${fh.id} ${street} seat ${a.seat} ${a.action}`).toBe(a.add);
      h = r.state;
    }
    // Captures that follow this street.
    let key: PriceKey | null;
    while ((key = nextCapture(h))) {
      const streetName = key === "p1" ? "flop" : key === "p2" ? "turn" : key === "p3" ? "river" : "open";
      if (missed.has(streetName) || prices[key.toUpperCase()] === null) {
        h = voidHand(h);
        break;
      }
      h = capturePrice(h, key, prices[key.toUpperCase()]!);
      if (key !== "p0") break;
    }
    if (h.phase !== "betting") break;
  }

  const cards: Record<number, [Card, Card]> = {};
  const mucked = (fh as { mucked?: number[] }).mucked ?? [];
  for (const [s, c] of Object.entries(fh.cards)) if (!mucked.includes(Number(s))) cards[Number(s)] = c as [Card, Card];
  const locks = Object.fromEntries(fh.seats.map((s) => [s, earliestLock(choices[s])]));
  return { state: h, result: settle(h, cards, locks) };
}

describe("fixtures/demo-hands.json replay", () => {
  it("holds the 12 hands of doc 02, five of them Cash Out hands", () => {
    expect(fixture.hands.length).toBe(12);
    expect(fixture.hands.filter((h) => JSON.stringify(h.streets).includes('"lock":true')).length).toBe(5);
  });
  for (const fh of fixture.hands) {
    it(fh.id, () => {
      const { state, result } = replay(fh);
      const e = fh.expected as Record<string, unknown>;
      const numKeys = (o: unknown) =>
        Object.fromEntries(Object.entries((o ?? {}) as Record<string, number>).map(([k, v]) => [Number(k), v]));

      expect(result.end).toBe(e.end === "fold_win" ? "foldWin" : e.end);
      expect(result.contributions).toEqual(numKeys(e.contributions));
      expect(result.pot).toBe(e.pot);
      expect(result.rake).toBe(e.rake);
      expect([...result.revealedSeats].sort()).toEqual(e.revealed_seats);
      expect(result.net).toEqual(numKeys(e.net));
      if (e.payouts) expect(result.payouts).toEqual(numKeys(e.payouts));
      if (e.refunds) expect(result.refunds).toEqual(numKeys(e.refunds));
      if (e.scores) expect(result.scores).toEqual(numKeys(e.scores));
      if (e.winners) expect(result.winners).toEqual(e.winners);
      if (e.odd_unit_to !== undefined) expect(result.oddUnitTo).toBe(e.odd_unit_to);
      if (e.uncalled_returned) {
        const [[seat, amt]] = Object.entries(e.uncalled_returned as Record<string, number>);
        expect(state.uncalled).toEqual({ seat: Number(seat), amount: amt });
      }
      expect(result.locks, `${fh.id} locks`).toEqual(numKeys(e.locks));
      const after = numKeys(e.stacks_after);
      for (const s of fh.seats) expect(DEFAULT_CONFIG.stack + result.net[s]).toBe(after[s]);
    });
  }
});

describe("betting rules", () => {
  it("raise cap of 4 per round, big blind counts pre-flop", () => {
    let h = startHand(DEFAULT_CONFIG, [0, 1], 0);
    h = applyAction(h, 0, "raise").state; // 2
    h = applyAction(h, 1, "raise").state; // 3
    h = applyAction(h, 0, "raise").state; // 4 = cap
    expect(legalActions(h, 1).raise).toBeNull();
    expect(legalActions(h, 1).call).toBe(1_000_000);
  });

  it("big blind gets the option when everyone limps", () => {
    let h = startHand(DEFAULT_CONFIG, [0, 1, 2], 0);
    h = applyAction(h, 0, "call").state;
    h = applyAction(h, 1, "call").state;
    expect(h.actor).toBe(2);
    expect(legalActions(h, 2).check).toBe(true);
    expect(legalActions(h, 2).raise).toBe(2_000_000);
  });

  it("rejects a check facing a bet and acting out of turn", () => {
    const h = startHand(DEFAULT_CONFIG, [0, 1, 2], 0);
    expect(() => applyAction(h, 0, "check")).toThrow();
    expect(() => applyAction(h, 1, "call")).toThrow();
  });

  it("fold win before the flop takes no rake", () => {
    let h = startHand(DEFAULT_CONFIG, [0, 1], 0);
    h = applyAction(h, 0, "fold").state;
    const r = settle(h, { 0: [1, 2], 1: [3, 4] });
    expect(r.rake).toBe(0);
    expect(r.net[1]).toBe(500_000);
    expect(r.revealedSeats).toEqual([]);
  });

  it("max commitment per player is 24", () => {
    let h = startHand(DEFAULT_CONFIG, [0, 1], 0);
    const raiseOut = () => {
      while (h.phase === "betting") {
        const seat = h.actor!;
        const l = legalActions(h, seat);
        h = applyAction(h, seat, l.raise !== null ? "raise" : l.bet !== null ? "bet" : "call").state;
      }
    };
    raiseOut();
    h = capturePrice(h, "p0", 15_000_000_000);
    for (const k of ["p1", "p2", "p3"] as PriceKey[]) {
      h = capturePrice(h, k, 15_000_000_000);
      raiseOut();
    }
    expect(h.players[0].committedHand).toBe(24_000_000);
    expect(h.players[1].committedHand).toBe(24_000_000);
  });
});
