import { describe, expect, it } from "vitest";
import type { TableView } from "@/game/types";
import { DWELL } from "../motion";
import { BURST_MS, burstFor } from "./WinBurst";
import { winTier } from "./useTableFx";

const U = 1_000_000;
function view(opts: { net: number; hero?: number | null; winners?: number[]; kind?: "showdown" | "foldWin" | "split" | "void"; heroBot?: boolean; bb?: number }): TableView {
  const hero = opts.hero === undefined ? 0 : opts.hero;
  const seat = (i: number, isBot: boolean) => ({ seat: i, name: isBot ? "Bot" : "You", isBot, net: i === 0 ? opts.net : -opts.net, revealed: false }) as any;
  return {
    id: "t", handNumber: 4, maxSeats: 2, heroSeat: hero, seats: [seat(0, !!opts.heroBot), seat(1, true)], button: 0,
    stage: opts.kind === "void" ? "void" : opts.kind === "foldWin" ? "foldWin" : "showdown", street: "river", actor: null, actionDeadline: null, window: null,
    pot: 0, totalPot: 0, prices: { p0: null, p1: null, p2: null, p3: null }, heroCards: null, heroLegal: null,
    result: { kind: opts.kind ?? "showdown", winners: opts.winners ?? [0], payouts: {}, refunds: {}, rake: 0, pot: 0, uncalled: null },
    nextHandAt: null, boardSource: "live", bigBlind: opts.bb,
  };
}

describe("win tiers", () => {
  it("count in big blinds: under 5, 5 to 15, over 15", () => {
    expect(winTier(4.99 * U)).toBe("win");
    expect(winTier(5 * U)).toBe("bigwin");
    expect(winTier(15 * U)).toBe("bigwin");
    expect(winTier(15.01 * U)).toBe("monster");
    expect(winTier(0)).toBeNull();
    expect(winTier(-3 * U)).toBeNull();
    // a 2 USDC big blind: 12 USDC is 6 BB
    expect(winTier(12 * U, 2 * U)).toBe("bigwin");
  });
  it("only the tier grows with the win: three sizes, three effects, nothing else", () => {
    const tiers = [1, 3, 4.9, 5, 10, 15, 16, 200].map((x) => burstFor(view({ net: x * U }))!.tier);
    expect(tiers).toEqual(["win", "win", "win", "bigwin", "bigwin", "bigwin", "monster", "monster"]);
  });
  it("celebrates the player's own win only", () => {
    expect(burstFor(view({ net: 20 * U }))?.tier).toBe("monster");
    expect(burstFor(view({ net: -20 * U, winners: [1] }))).toBeNull(); // a bot won
    expect(burstFor(view({ net: 20 * U, hero: null }))).toBeNull(); // spectator
    expect(burstFor(view({ net: 20 * U, heroBot: true }))).toBeNull(); // never for a bot
    expect(burstFor(view({ net: 1 * U, kind: "split", winners: [0, 1] }))).toBeNull();
    expect(burstFor(view({ net: 0, kind: "void", winners: [] }))).toBeNull();
    expect(burstFor(view({ net: 2 * U, kind: "foldWin" }))?.tier).toBe("win");
  });
  it("fits in the settle dwell", () => {
    for (const ms of Object.values(BURST_MS)) expect(ms).toBeLessThanOrEqual(DWELL.settle);
  });
});
