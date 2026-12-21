import { describe, expect, it } from "vitest";
import { XP, levelFromXp, newAchievements, pickMissions, privateFlags, xpForHand, xpForLevel, DAILY_POOL, type HandOutcome, type Stats } from "./progression";

const P0 = 15_000_000_000;
const base = (o: Partial<HandOutcome>): HandOutcome => ({
  handId: "t",
  played: true,
  heroCards: [3, 1],
  heroFolded: false,
  won: false,
  wonAtShowdown: false,
  foldWin: false,
  split: false,
  netBase: 0,
  potBase: 0,
  timedOut: false,
  void: false,
  prices: { p0: P0, p1: P0 + 1e6, p2: P0 + 2e6, p3: P0 + 3e6 },
  endPrice: P0 + 3e6,
  bestShowdownScore: null,
  firstOfDay: false,
  vsHumans: false,
  ...o,
});
const total = (o: HandOutcome) => xpForHand(o, privateFlags(o)).reduce((a, l) => a + l.xp, 0);
const stats: Stats = { hands: 0, wins: 0, showdownWins: 0, bluffWins: 0, correctFolds: 0, bestPot: 0, winStreak: 0, bestStreak: 0, noTimeoutRun: 0 };

describe("XP rules (doc 13 §6)", () => {
  it("hand played gives 5; a timeout gives none", () => {
    expect(total(base({}))).toBe(XP.handPlayed);
    expect(total(base({ timedOut: true }))).toBe(0);
  });
  it("win +10, showdown win +5 more", () => {
    expect(total(base({ won: true }))).toBe(XP.handPlayed + XP.win);
    expect(total(base({ won: true, wonAtShowdown: true }))).toBe(XP.handPlayed + XP.win + XP.showdownBonus);
  });
  it("first hand of the day +20", () => {
    expect(total(base({ firstOfDay: true }))).toBe(XP.handPlayed + XP.firstHandOfDay);
  });
  it("XP never depends on pot or bet size", () => {
    expect(total(base({ won: true, potBase: 2_000_000 }))).toBe(total(base({ won: true, potBase: 90_000_000 })));
  });
  it("bluff win: fold win while your own meter was negative", () => {
    const bluff = base({ won: true, foldWin: true, heroCards: [-4, -2], endPrice: P0 + 5e6, prices: { p0: P0, p1: P0 + 2e6, p2: P0 + 5e6, p3: null } });
    expect(privateFlags(bluff).bluffWin).toBe(true);
    expect(total(bluff)).toBe(XP.handPlayed + XP.win + XP.bluffWin);
    const honest = { ...bluff, heroCards: [4, 2] as [number, number] };
    expect(privateFlags(honest).bluffWin).toBe(false);
  });
  it("correct fold: your hand would have scored below the winner", () => {
    const f = base({ heroFolded: true, heroCards: [-3, -1], bestShowdownScore: 2 * 3e6 });
    expect(privateFlags(f).correctFold).toBe(true);
    expect(total(f)).toBe(XP.handPlayed + XP.correctFold);
  });
  it("bad beat: winning at the TURN, losing at the CLOSE", () => {
    const b = base({ heroCards: [2, 1], prices: { p0: P0, p1: P0 + 1e6, p2: P0 + 3e6, p3: P0 - 1e6 }, bestShowdownScore: 2e6 });
    expect(privateFlags(b).badBeat).toBe(true);
  });
  it("void hands give no XP", () => {
    expect(total(base({ void: true }))).toBe(0);
  });
});

describe("levels", () => {
  it("level curve is 100 × level^1.4", () => {
    expect(xpForLevel(1)).toBe(100);
    expect(levelFromXp(0).level).toBe(1);
    expect(levelFromXp(99).level).toBe(1);
    expect(levelFromXp(100).level).toBe(2);
    expect(levelFromXp(100 + xpForLevel(2)).level).toBe(3);
  });
  it("caps at 50", () => {
    expect(levelFromXp(10_000_000).level).toBe(50);
  });
});

describe("missions and achievements", () => {
  it("picks distinct daily missions deterministically", () => {
    const a = pickMissions(DAILY_POOL, 123, 3).map((m) => m.id);
    expect(new Set(a).size).toBe(3);
    expect(pickMissions(DAILY_POOL, 123, 3).map((m) => m.id)).toEqual(a);
  });
  it("Diamond Hands for winning with 9× or more; Flatliner for FLAT", () => {
    const o = base({ won: true, heroCards: [5, 4] });
    expect(newAchievements(o, privateFlags(o), stats, 1, new Set())).toContain("diamond");
    const f = base({ won: true, heroCards: [3, -3] });
    expect(newAchievements(f, privateFlags(f), stats, 1, new Set())).toContain("flatliner");
  });
});
