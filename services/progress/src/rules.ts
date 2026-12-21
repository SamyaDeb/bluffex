// Counting rules: public settled data in, XP out. Pure, so the tests can run them on made-up
// results. The XP values are the web app's own (game/progression.ts), minus everything that
// needs private data: bluff wins, good folds and bad beats need the player's cards and stay
// on the player's device; "first hand of the day" is left out so nothing here keeps time.
import { levelFromXp, rankOf, XP } from "@/game/progression";

/** The public part of a settled hand, as the program writes it into `Hand.lastResult`. */
export interface PublicResult {
  handNumber: bigint;
  /** 1 showdown, 2 won without showdown, 3 void (END_NAMES). 0: nothing settled yet. */
  end: number;
  dealtIn: number;
  winners: number;
  /** The wallet in each seat for this hand. */
  players: string[];
}
/** Who sits in each seat now, with the program's bot flag (set only by the operator's co-signature). */
export interface SeatNow {
  wallet: string;
  isBot: boolean;
}
export interface PlayerStats {
  xp: number;
  hands: number;
  wins: number;
  showdownWins: number;
}
export interface ProgressState {
  players: Record<string, PlayerStats>;
  /** Wallets the program flagged as bots, and wallets it showed as people. */
  bots: string[];
  humans: string[];
  /** The last hand counted per table. */
  counted: Record<string, string>;
}
export const emptyState = (): ProgressState => ({ players: {}, bots: [], humans: [], counted: {} });

const has = (mask: number, seat: number) => (mask & (1 << seat)) !== 0;

export interface Counted {
  counted: { wallet: string; xp: number }[];
  bots: string[];
  /** Seen neither as a bot nor as a person: never counted, never ranked. */
  unclassified: string[];
}

/** Counts one settled hand once. Returns null if it was counted already or is not settled. */
export function countResult(s: ProgressState, table: string, r: PublicResult, seats: SeatNow[]): Counted | null {
  if (r.end === 0) return null;
  const last = s.counted[table];
  if (last !== undefined && BigInt(last) >= r.handNumber) return null;
  s.counted[table] = r.handNumber.toString();
  // learn from the seats as they are now: the program's flag is the only test of a bot
  for (const seat of seats) {
    if (!seat.wallet) continue;
    const list = seat.isBot ? s.bots : s.humans;
    if (!list.includes(seat.wallet)) list.push(seat.wallet);
  }
  const out: Counted = { counted: [], bots: [], unclassified: [] };
  for (let i = 0; i < r.players.length; i++) {
    if (!has(r.dealtIn, i)) continue;
    const w = r.players[i];
    const here = seats[i]?.wallet === w ? seats[i] : null;
    const bot = here ? here.isBot : s.bots.includes(w) ? true : s.humans.includes(w) ? false : null;
    if (bot === null) {
      out.unclassified.push(w);
      continue;
    }
    if (bot) {
      out.bots.push(w);
      continue;
    }
    const xp = xpOf(r, i);
    const p = (s.players[w] ??= { xp: 0, hands: 0, wins: 0, showdownWins: 0 });
    if (r.end === 3) continue; // void: refunded, no XP (as in the app)
    p.xp += xp;
    p.hands += 1;
    if (has(r.winners, i)) p.wins += 1;
    if (has(r.winners, i) && r.end === 1) p.showdownWins += 1;
    out.counted.push({ wallet: w, xp });
  }
  return out;
}

/** XP for one seat: hand played, hand won, showdown win. Never the size of a bet or a pot. */
export function xpOf(r: PublicResult, seat: number): number {
  if (r.end === 3 || !has(r.dealtIn, seat)) return 0;
  const won = has(r.winners, seat);
  return XP.handPlayed + (won ? XP.win : 0) + (won && r.end === 1 ? XP.showdownBonus : 0);
}

export interface Ranked extends PlayerStats {
  wallet: string;
  level: number;
  rank: string;
  place: number;
}
/** People only: a wallet the program ever flagged as a bot is never ranked. */
export function leaderboard(s: ProgressState, limit = 50): Ranked[] {
  return Object.entries(s.players)
    .filter(([w]) => !s.bots.includes(w) && s.humans.includes(w))
    .sort(([a, x], [b, y]) => y.xp - x.xp || y.wins - x.wins || (a < b ? -1 : 1))
    .slice(0, limit)
    .map(([wallet, p], i) => {
      const level = levelFromXp(p.xp).level;
      return { wallet, ...p, level, rank: rankOf(level), place: i + 1 };
    });
}
export function playerOf(s: ProgressState, wallet: string) {
  if (s.bots.includes(wallet)) return { wallet, bot: true };
  const p = s.players[wallet] ?? { xp: 0, hands: 0, wins: 0, showdownWins: 0 };
  const l = levelFromXp(p.xp);
  const place = leaderboard(s, Infinity).findIndex((r) => r.wallet === wallet);
  return { wallet, ...p, level: l.level, into: l.into, need: l.need, rank: rankOf(l.level), place: place < 0 ? null : place + 1 };
}
