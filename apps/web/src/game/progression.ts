// Progression rules (doc 13 §6). Pure functions, shared by the client and the
// future services/progress. XP rewards playing well and finishing hands — never
// bet size. "Private" checks (bluff win, correct fold, bad beat) use the owner's
// own cards, run only on the owner's client, and are never published.

export const XP = {
  handPlayed: 5,
  win: 10,
  showdownBonus: 5,
  bluffWin: 15,
  correctFold: 5,
  firstHandOfDay: 20,
} as const;

/** XP needed to go from `level` to `level + 1`. */
export function xpForLevel(level: number): number {
  return Math.round(100 * Math.pow(level, 1.4));
}

export function levelFromXp(xp: number): { level: number; into: number; need: number; progress: number } {
  let level = 1;
  let rest = xp;
  while (level < 50 && rest >= xpForLevel(level)) {
    rest -= xpForLevel(level);
    level++;
  }
  const need = level >= 50 ? 1 : xpForLevel(level);
  return { level, into: rest, need, progress: level >= 50 ? 1 : rest / need };
}

export function rankOf(level: number): string {
  return level >= 40 ? "Market Maker" : level >= 30 ? "Whale" : level >= 20 ? "Chartist" : level >= 10 ? "Degen" : "Paper Hands";
}

/** Everything about one finished hand from the viewer's seat. */
export interface HandOutcome {
  handId: string;
  played: boolean; // dealt in, not sitting out
  heroCards: [number, number] | null; // private
  heroFolded: boolean;
  won: boolean;
  wonAtShowdown: boolean;
  foldWin: boolean;
  split: boolean;
  netBase: number; // base units
  potBase: number;
  timedOut: boolean;
  void: boolean;
  prices: { p0: number | null; p1: number | null; p2: number | null; p3: number | null };
  /** Price when the hand ended (fold wins end before the close). */
  endPrice: number | null;
  /** Best showdown score among revealed hands (public), if any. */
  bestShowdownScore: number | null;
  heroFoldedOnFlopAndTurnAgainst?: boolean;
  firstOfDay: boolean;
  /** Hand had at least one human opponent. */
  vsHumans: boolean;
}

export interface PrivateFlags {
  bluffWin: boolean;
  correctFold: boolean;
  badBeat: boolean;
  againstTheTape: boolean;
}

export function privateFlags(o: HandOutcome): PrivateFlags {
  const none = { bluffWin: false, correctFold: false, badBeat: false, againstTheTape: false };
  if (!o.heroCards || o.void) return none;
  const net = o.heroCards[0] + o.heroCards[1];
  const { p0, p1, p2, p3 } = o.prices;
  const meterAt = (p: number | null) => (p0 !== null && p !== null ? net * (p - p0) : null);
  const end = meterAt(o.endPrice);
  const bluffWin = o.foldWin && o.won && end !== null && end < 0;
  const heroScoreAtClose = meterAt(p3);
  const correctFold = o.heroFolded && heroScoreAtClose !== null && o.bestShowdownScore !== null && heroScoreAtClose < o.bestShowdownScore;
  const atTurn = meterAt(p2);
  const badBeat = !o.won && o.wonAtShowdown === false && !o.heroFolded && p3 !== null && atTurn !== null && atTurn > 0 && (heroScoreAtClose ?? 0) < (o.bestShowdownScore ?? 0);
  const f = meterAt(p1);
  const againstTheTape = o.won && f !== null && atTurn !== null && f < 0 && atTurn < 0;
  return { bluffWin, correctFold, badBeat, againstTheTape };
}

export interface XpLine {
  label: string;
  xp: number;
  private?: boolean;
}

export function xpForHand(o: HandOutcome, flags: PrivateFlags): XpLine[] {
  if (!o.played || o.void) return o.void && o.played ? [{ label: "Hand void · refunded", xp: 0 }] : [];
  const lines: XpLine[] = [];
  if (!o.timedOut) lines.push({ label: "Hand played", xp: XP.handPlayed });
  if (o.firstOfDay) lines.push({ label: "First hand of the day", xp: XP.firstHandOfDay });
  if (o.won) lines.push({ label: o.split ? "Split pot" : "Hand won", xp: XP.win });
  if (o.won && o.wonAtShowdown) lines.push({ label: "Showdown win", xp: XP.showdownBonus });
  if (flags.bluffWin) lines.push({ label: "Bluff!", xp: XP.bluffWin, private: true });
  if (flags.correctFold) lines.push({ label: "Good fold", xp: XP.correctFold, private: true });
  return lines;
}

// ---------- missions ----------

export interface MissionDef {
  id: string;
  title: string;
  goal: number;
  xp: number;
  kind: "daily" | "weekly" | "story";
  /** Progress this hand adds. */
  step: (o: HandOutcome, f: PrivateFlags) => number;
  reward?: string; // cosmetic id
}

const isShort = (o: HandOutcome) => !!o.heroCards && o.heroCards[0] + o.heroCards[1] < 0;
const smallHand = (o: HandOutcome) => !!o.heroCards && Math.abs(o.heroCards[0] + o.heroCards[1]) <= 1;

export const DAILY_POOL: MissionDef[] = [
  { id: "d-play10", title: "Play 10 hands", goal: 10, xp: 40, kind: "daily", step: (o) => (o.played && !o.void ? 1 : 0) },
  { id: "d-short", title: "Win a hand as SHORT", goal: 1, xp: 50, kind: "daily", step: (o) => (o.won && isShort(o) ? 1 : 0) },
  { id: "d-longzone", title: "See a CLOSE in the LONG zone", goal: 1, xp: 30, kind: "daily", step: (o) => (o.prices.p3 !== null && o.prices.p0 !== null && o.prices.p3 > o.prices.p0 ? 1 : 0) },
  { id: "d-nosd", title: "Win without showdown", goal: 1, xp: 50, kind: "daily", step: (o) => (o.foldWin && o.won ? 1 : 0) },
  { id: "d-showdown3", title: "Reach 3 showdowns", goal: 3, xp: 40, kind: "daily", step: (o) => (o.prices.p3 !== null && !o.heroFolded ? 1 : 0) },
  { id: "d-win3", title: "Win 3 hands", goal: 3, xp: 60, kind: "daily", step: (o) => (o.won ? 1 : 0) },
];

export const WEEKLY_POOL: MissionDef[] = [
  { id: "w-small", title: "Win 3 showdowns with FLAT or ±1×", goal: 3, xp: 150, kind: "weekly", step: (o) => (o.wonAtShowdown && o.won && smallHand(o) ? 1 : 0) },
  { id: "w-play50", title: "Play 50 hands", goal: 50, xp: 120, kind: "weekly", step: (o) => (o.played && !o.void ? 1 : 0) },
  { id: "w-bluff3", title: "Land 3 bluffs", goal: 3, xp: 150, kind: "weekly", step: (_o, f) => (f.bluffWin ? 1 : 0) },
];

export const STORY: MissionDef[] = [
  { id: "s1", title: "Your first hand", goal: 1, xp: 50, kind: "story", step: (o) => (o.played && !o.void ? 1 : 0), reward: "back-solana" },
  { id: "s2", title: "Read the board: win a showdown", goal: 1, xp: 80, kind: "story", step: (o) => (o.won && o.wonAtShowdown ? 1 : 0), reward: "theme-sunset" },
  { id: "s3", title: "Your first bluff", goal: 1, xp: 100, kind: "story", step: (_o, f) => (f.bluffWin ? 1 : 0), reward: "fx-laser" },
  { id: "s4", title: "Fold like a pro", goal: 1, xp: 80, kind: "story", step: (_o, f) => (f.correctFold ? 1 : 0), reward: "back-gold" },
];

/** Pick n missions from a pool for a period index (deterministic). */
export function pickMissions(pool: MissionDef[], period: number, n: number): MissionDef[] {
  const out: MissionDef[] = [];
  let s = period * 2654435761;
  const idx = pool.map((_, i) => i);
  for (let k = 0; k < n && idx.length; k++) {
    s = (s * 1103515245 + 12345) >>> 0;
    out.push(pool[idx.splice(s % idx.length, 1)[0]]);
  }
  return out;
}

// ---------- achievements ----------

export interface AchievementDef {
  id: string;
  title: string;
  desc: string;
  icon: string;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: "diamond", title: "Diamond Hands", desc: "Win holding LONG 9× or SHORT 9× or more", icon: "💎" },
  { id: "flatliner", title: "Flatliner", desc: "Win with FLAT", icon: "➖" },
  { id: "bluffmaster", title: "Bluff Master", desc: "10 bluff wins", icon: "🃏" },
  { id: "tape", title: "Against the Tape", desc: "Win after the chart went against you at FLOP and TURN", icon: "📉" },
  { id: "exact", title: "Exact Close", desc: "Win a split where CLOSE = OPEN", icon: "🎯" },
  { id: "survivor", title: "Survivor", desc: "50 hands in a row without timing out", icon: "🛡️" },
  { id: "streak5", title: "On Fire", desc: "Win 5 hands in a row", icon: "🔥" },
  { id: "lvl10", title: "Degen", desc: "Reach level 10", icon: "⬢" },
];

export interface Stats {
  hands: number;
  wins: number;
  showdownWins: number;
  bluffWins: number; // private
  correctFolds: number; // private
  bestPot: number;
  winStreak: number;
  bestStreak: number;
  noTimeoutRun: number;
}

export function newAchievements(o: HandOutcome, f: PrivateFlags, s: Stats, level: number, have: Set<string>): string[] {
  const got: string[] = [];
  const net = o.heroCards ? o.heroCards[0] + o.heroCards[1] : null;
  const add = (id: string, cond: boolean) => cond && !have.has(id) && got.push(id);
  add("diamond", o.won && net !== null && Math.abs(net) >= 9);
  add("flatliner", o.won && net === 0);
  add("bluffmaster", s.bluffWins >= 10);
  add("tape", f.againstTheTape);
  add("exact", o.won && o.split && o.prices.p0 !== null && o.prices.p0 === o.prices.p3);
  add("survivor", s.noTimeoutRun >= 50);
  add("streak5", s.winStreak >= 5);
  add("lvl10", level >= 10);
  return got;
}

// ---------- cosmetics ----------

export interface Cosmetic {
  id: string;
  slot: "back" | "theme" | "chips" | "frame" | "fx";
  name: string;
  how: string;
  /** Unlocked automatically at this level. */
  level?: number;
  /** Listed, but nothing draws it yet, so it cannot be equipped. */
  comingSoon?: boolean;
}

export const COSMETICS: Cosmetic[] = [
  { id: "back-classic", slot: "back", name: "House Black", how: "Starter", level: 1 },
  { id: "back-solana", slot: "back", name: "Solana Silk", how: "Story: Your first hand" },
  { id: "back-gold", slot: "back", name: "Gold Foil", how: "Story: Fold like a pro" },
  { id: "theme-indigo", slot: "theme", name: "Emerald Felt", how: "Starter", level: 1 },
  { id: "theme-sunset", slot: "theme", name: "Burgundy Felt", how: "Story: Read the board" },
  { id: "theme-matrix", slot: "theme", name: "Midnight Felt", how: "Reach level 5", level: 5 },
  { id: "fx-coins", slot: "fx", name: "Coin Burst", how: "Starter", level: 1, comingSoon: true },
  { id: "fx-laser", slot: "fx", name: "Laser Show", how: "Story: Your first bluff", comingSoon: true },
  { id: "frame-sol", slot: "frame", name: "Solana Frame", how: "Reach level 3", level: 3, comingSoon: true },
];

export function isEquippable(c: Cosmetic): boolean {
  return !c.comingSoon;
}

/** Name for a mission reward, marked when the item cannot be used yet. */
export function rewardName(id: string): string {
  const c = COSMETICS.find((x) => x.id === id);
  if (!c) return id;
  return isEquippable(c) ? c.name : `${c.name} (coming soon)`;
}
