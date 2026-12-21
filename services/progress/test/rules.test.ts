import { describe, expect, it } from "vitest";
import { countResult, emptyState, leaderboard, playerOf, xpOf, type PublicResult, type SeatNow } from "../src/rules.ts";

const A = "Alice1111111111111111111111111111111111111", B = "Bob11111111111111111111111111111111111111", BOT = "Bot111111111111111111111111111111111111111", X = "Xeno11111111111111111111111111111111111111";
const seats = (...s: [string, boolean][]): SeatNow[] => [0, 1, 2, 3].map((i) => (s[i] ? { wallet: s[i][0], isBot: s[i][1] } : { wallet: "", isBot: false }));
const res = (n: number, end: number, dealtIn: number, winners: number, players: string[]): PublicResult => ({ handNumber: BigInt(n), end, dealtIn, winners, players });

describe("progress from public results", () => {
  it("counts a showdown win, a loss and leaves the bot out", () => {
    const s = emptyState();
    const r = countResult(s, "7", res(10, 1, 0b0111, 0b0001, [A, B, BOT, ""]), seats([A, false], [B, false], [BOT, true]))!;
    expect(r.counted).toEqual([{ wallet: A, xp: 20 }, { wallet: B, xp: 5 }]);
    expect(r.bots).toEqual([BOT]);
    expect(s.players[BOT]).toBeUndefined();
    expect(leaderboard(s).map((p) => p.wallet)).toEqual([A, B]);
    expect(playerOf(s, BOT)).toEqual({ wallet: BOT, bot: true });
  });
  it("counts each hand once, and only settled hands", () => {
    const s = emptyState(), now = seats([A, false], [B, false]);
    expect(countResult(s, "7", res(10, 0, 0b11, 0, [A, B]), now)).toBeNull();
    expect(countResult(s, "7", res(10, 2, 0b11, 0b10, [A, B]), now)).not.toBeNull();
    expect(countResult(s, "7", res(10, 2, 0b11, 0b10, [A, B]), now)).toBeNull();
    expect(countResult(s, "7", res(9, 2, 0b11, 0b10, [A, B]), now)).toBeNull();
    expect(countResult(s, "8", res(10, 2, 0b11, 0b10, [A, B]), now)).not.toBeNull(); // another table
    expect(s.players[B]).toMatchObject({ hands: 2, wins: 2, showdownWins: 0, xp: 30 });
  });
  it("gives no XP for a void hand, and none for the size of a pot", () => {
    expect(xpOf(res(1, 3, 0b11, 0, [A, B]), 0)).toBe(0);
    // a fold win: hand played plus a win, no showdown bonus, whatever the pot
    expect(xpOf(res(1, 2, 0b11, 0b01, [A, B]), 0)).toBe(15);
  });
  it("tells bots apart by the program's flag, never by name", () => {
    const s = emptyState();
    // a person who calls themself "Bot…" is a person; a bot with a person's name is a bot
    countResult(s, "7", res(1, 1, 0b11, 0b11, [BOT, A]), seats([BOT, false], [A, true]));
    expect(leaderboard(s).map((p) => p.wallet)).toEqual([BOT]);
  });
  it("never counts or ranks a wallet it cannot place", () => {
    const s = emptyState();
    // X played but has left, and was never seen seated: not counted
    const r = countResult(s, "7", res(1, 1, 0b11, 0b01, [X, A]), seats(["", false], [A, false]))!;
    expect(r.unclassified).toEqual([X]);
    expect(s.players[X]).toBeUndefined();
    // a bot seen once keeps its flag after it leaves
    countResult(s, "7", res(2, 1, 0b11, 0b01, [BOT, A]), seats([BOT, true], [A, false]));
    const after = countResult(s, "7", res(3, 1, 0b11, 0b01, [BOT, A]), seats(["", false], [A, false]))!;
    expect(after.bots).toEqual([BOT]);
    expect(leaderboard(s).map((p) => p.wallet)).toEqual([A]);
  });
  it("ranks people by XP, with level and rank from the app's rules", () => {
    const s = emptyState();
    for (let n = 1; n <= 12; n++) countResult(s, "7", res(n, 1, 0b11, 0b01, [A, B]), seats([A, false], [B, false]));
    const [a, b] = leaderboard(s);
    expect([a.wallet, a.place, a.xp, b.wallet, b.place, b.xp]).toEqual([A, 1, 240, B, 2, 60]);
    expect(a.level).toBe(2);
    expect(a.rank).toBe("Paper Hands");
  });
});
