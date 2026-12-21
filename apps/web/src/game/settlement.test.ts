import { describe, expect, it } from "vitest";
import { settlementLine } from "./settlement";
import type { ResultView, SeatView, TableView } from "./types";

const seat = (i: number, name: string, isBot = false): SeatView => ({
  seat: i, name, isBot, isHero: name === "You", stack: 30e6, status: "active", inHand: true, bet: 0, last: null, isActor: false, blind: null, revealed: null, scorePct: null, isWinner: false, payout: 0, net: null,
});
const view = (result: ResultView | null, handNumber = 12): TableView => ({
  id: "7", handNumber, maxSeats: 4, heroSeat: 0, seats: [seat(0, "You"), seat(1, "Bot 2", true), null, null], button: 0, stage: result ? "showdown" : "betting", street: "river", actor: null, actionDeadline: null, window: null,
  pot: 0, totalPot: 0, prices: { p0: null, p1: null, p2: null, p3: null }, heroCards: null, heroLegal: null, result, nextHandAt: null, boardSource: "live",
});
const result = (r: Partial<ResultView>): ResultView => ({ kind: "showdown", winners: [1], payouts: {}, refunds: {}, rake: 0, pot: 0, uncalled: null, ...r });

describe("settlementLine", () => {
  it("is empty until the program has settled the hand", () => {
    expect(settlementLine(view(null))).toBeNull();
    expect(settlementLine(view(result({}), 0))).toBeNull();
  });
  it("names pot, rake and who was paid, labelling bots", () => {
    expect(settlementLine(view(result({ pot: 15_000_000, rake: 750_000, payouts: { 1: 14_250_000 } })))).toEqual({
      handNumber: 12, title: "Hand #12 · Pot paid on-chain", detail: "pot 15 · rake 0.75 · paid Bot 2 (bot) 14.25",
    });
  });
  it("lists every share of a split pot", () => {
    const l = settlementLine(view(result({ kind: "split", winners: [0, 1], pot: 4_000_000, payouts: { 0: 2_000_000, 1: 2_000_000 } })));
    expect(l?.detail).toBe("pot 4 · rake 0 · paid You 2, Bot 2 (bot) 2");
  });
  it("says refunded for a void hand", () => {
    expect(settlementLine(view(result({ kind: "void", winners: [], refunds: { 0: 1e6, 1: 1e6 } })))).toEqual({ handNumber: 12, title: "Hand #12 · Refunded on-chain", detail: "void · every bet returned · no rake" });
  });
});

describe("the chip names its hand, since the linked account moves on", () => {
  it("carries the hand number in the title and warns that the link shows the latest result", async () => {
    const { LATEST_RESULT_NOTE } = await import("./settlement");
    expect(settlementLine(view(result({ pot: 2_000_000, payouts: { 0: 2_000_000 } }), 41))?.title).toBe("Hand #41 · Pot paid on-chain");
    expect(LATEST_RESULT_NOTE).toMatch(/latest settled hand only/);
  });
});
