// Moment cards (Play the Market, Phase C). Pure rules: public settled-hand data in, moments
// out. Shared by services/moments, which mints them, and the web app, which shows them (the
// way services/progress shares game/progression.ts).
//
// Everything here is public: the program's `Hand.lastResult` (who was dealt in, who won, how
// the hand ended, the captured prices, and only the cards that were revealed at showdown) and
// each seat's wallet and bot flag. Folded and mucked cards are never known, so a win without
// showdown is "Took it down", never a "bluff". Bots never earn anything. Nothing here grows
// with the size of a bet or a pot, and nothing changes play or odds: the cards are cosmetic.

export type MomentId = "first_win" | "took_it_down" | "won_with_flat" | "river_comeback" | "biggest_move" | "hot_streak" | "split_pot" | "full_table";

export const MOMENTS: Record<MomentId, { name: string; about: string }> = {
  first_win: { name: "First win", about: "The first hand you won." },
  took_it_down: { name: "Took it down", about: "Everyone else folded. Your cards were never shown." },
  won_with_flat: { name: "Won with Flat", about: "Won at showdown holding a Flat hand (Long and Short cancel out)." },
  river_comeback: { name: "River comeback", about: "Behind at the turn on the revealed hands, ahead at the close." },
  biggest_move: { name: "Biggest move", about: "Your win with the largest move from OPEN to CLOSE." },
  hot_streak: { name: "Hot streak", about: "Three hands won in a row." },
  split_pot: { name: "Split pot", about: "Tied at showdown and shared the pot." },
  full_table: { name: "Beat a full table", about: "Won a hand that four players were dealt into." },
};
export const MOMENT_IDS = Object.keys(MOMENTS) as MomentId[];

/** The public part of a settled hand, as the program writes it into `Hand.lastResult`. */
export interface PublicHand {
  table: string;
  handNumber: bigint;
  /** 1 showdown, 2 won without showdown, 3 void. 0: nothing settled. */
  end: number;
  dealtIn: number;
  winners: number;
  revealed: number;
  /** Wallet per seat for this hand. */
  players: string[];
  /** Cards per seat; meaningful only for revealed seats. Signed leverage, +Long −Short. */
  cards: number[][];
  /** P0..P3, exponent −8; 0 if not captured. */
  prices: bigint[];
  /** Cash Out per seat (0 none, 1 flop, 2 turn), public only for revealed seats. Absent: none. */
  locks?: number[];
}
/** Who sits in each seat now, with the program's bot flag (set only with the operator's co-signature). */
export interface SeatNow {
  wallet: string;
  isBot: boolean;
}

export interface Earned {
  moment: MomentId;
  table: string;
  hand: string;
  /** Your revealed score in points, net × (P_end − P0) / P0 × 10,000, rounded, where P_end is
   *  your Cash Out price if you locked, else P3; null if your cards were not shown. */
  points: number | null;
  /** |P3 − P0| / P0 in basis points, one decimal; null without both prices. */
  moveBps: number | null;
}
export interface WalletMoments {
  /** Wins in a row among non-void hands this wallet was dealt into. */
  streak: number;
  wins: number;
  earned: Partial<Record<MomentId, Earned>>;
}
export interface MomentsState {
  wallets: Record<string, WalletMoments>;
  bots: string[];
  humans: string[];
  /** Last hand counted per table. */
  counted: Record<string, string>;
  /** Moments already minted per wallet: never replaced (biggest_move stops moving). */
  frozen: Record<string, MomentId[]>;
}
export const emptyMoments = (): MomentsState => ({ wallets: {}, bots: [], humans: [], counted: {}, frozen: {} });

const has = (mask: number, seat: number) => (mask & (1 << seat)) !== 0;
const seatsOf = (mask: number) => [0, 1, 2, 3].filter((s) => has(mask, s));
const net = (c: number[] | undefined) => (c ? (c[0] ?? 0) + (c[1] ?? 0) : 0);

/** Points for a revealed hand: net × (P3 − P0) / P0 × 10,000, rounded to a whole point. */
export function scorePoints(n: number, p0: bigint, p3: bigint): number | null {
  if (p0 <= 0n || p3 <= 0n) return null;
  const v = Math.round((n * Number(p3 - p0) * 10_000) / Number(p0));
  return v === 0 ? 0 : v;
}
export function moveBps(p0: bigint, p3: bigint): number | null {
  if (p0 <= 0n || p3 <= 0n) return null;
  return Math.round((Math.abs(Number(p3 - p0)) * 100_000) / Number(p0)) / 10;
}

export interface CountedHand {
  /** New or improved moments, per wallet. */
  earned: { wallet: string; moment: MomentId }[];
  bots: string[];
  unclassified: string[];
}

/** Counts one settled hand once (per table, in hand order). Null if already counted or not settled. */
export function countMoments(s: MomentsState, h: PublicHand, seats: SeatNow[]): CountedHand | null {
  if (h.end === 0) return null;
  const last = s.counted[h.table];
  if (last !== undefined && BigInt(last) >= h.handNumber) return null;
  s.counted[h.table] = h.handNumber.toString();
  // Hands were missed at this table (service down, PER cut off). One of them may have been a
  // loss, so no streak may carry across the gap: reset it for everyone seated here.
  if (last !== undefined && h.handNumber - BigInt(last) > 1n) {
    for (const w of [...seats.map((x) => x.wallet), ...h.players]) {
      const m = w ? s.wallets[w] : undefined;
      if (m) m.streak = 0;
    }
  }
  for (const seat of seats) {
    if (!seat.wallet) continue;
    const list = seat.isBot ? s.bots : s.humans;
    if (!list.includes(seat.wallet)) list.push(seat.wallet);
  }
  const out: CountedHand = { earned: [], bots: [], unclassified: [] };
  if (h.end === 3) return out; // void: everyone refunded, nothing earned, streaks untouched
  const [p0, , p2, p3] = [h.prices[0] ?? 0n, h.prices[1] ?? 0n, h.prices[2] ?? 0n, h.prices[3] ?? 0n];
  const dealt = seatsOf(h.dealtIn), winners = seatsOf(h.winners), shown = seatsOf(h.revealed);
  const showdown = h.end === 1;
  // Revealed scores at the turn (P2) and close (P3), public because those cards were shown.
  const turnScore = (seat: number) => BigInt(net(h.cards[seat])) * (p2 - p0);

  for (const i of dealt) {
    const w = h.players[i];
    if (!w) continue;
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
    const m = (s.wallets[w] ??= { streak: 0, wins: 0, earned: {} });
    const won = winners.includes(i);
    m.streak = won ? m.streak + 1 : 0;
    if (!won) continue;
    m.wins += 1;
    const mine = shown.includes(i);
    const end = lockedEnd(h, i) ?? p3;
    const base: Omit<Earned, "moment"> = { table: h.table, hand: h.handNumber.toString(), points: mine ? scorePoints(net(h.cards[i]), p0, end) : null, moveBps: moveBps(p0, p3) };
    const give = (moment: MomentId, better?: (old: Earned) => boolean) => {
      const old = m.earned[moment];
      if (old && (s.frozen[w]?.includes(moment) || !better || !better(old))) return;
      m.earned[moment] = { moment, ...base };
      out.earned.push({ wallet: w, moment });
    };
    give("first_win");
    if (h.end === 2) give("took_it_down");
    if (showdown && mine && net(h.cards[i]) === 0) give("won_with_flat");
    if (showdown && mine && p2 > 0n && shown.length >= 2) {
      const behind = shown.some((o) => o !== i && turnScore(o) > turnScore(i));
      if (behind) give("river_comeback");
    }
    if (base.moveBps !== null) give("biggest_move", (old) => (old.moveBps ?? -1) < base.moveBps!);
    if (m.streak >= 3) give("hot_streak");
    if (showdown && winners.length >= 2) give("split_pot");
    if (dealt.length === 4) give("full_table");
  }
  return out;
}

/** A revealed seat's Cash Out price (P1 or P2), or null if it held or was not revealed. */
function lockedEnd(h: PublicHand, seat: number): bigint | null {
  if (!((h.revealed >> seat) & 1)) return null;
  const lock = h.locks?.[seat] ?? 0;
  return lock === 1 || lock === 2 ? (h.prices[lock] ?? null) : null;
}

/** The exact text a wallet signs to claim one moment. The service rebuilds it from its own
 *  record and accepts only an exact match, so a signature is bound to this table and hand. */
export function claimMessage(wallet: string, e: Pick<Earned, "moment" | "table" | "hand">): string {
  return ["Bluffex moment claim", `moment: ${e.moment}`, `wallet: ${wallet}`, `table: ${e.table}`, `hand: ${e.hand}`, "Solana devnet · cosmetic · not for sale"].join("\n");
}

/** On-chain attributes of a minted card (Metaplex Core Attributes plugin: strings). */
export function cardAttributes(e: Earned): { key: string; value: string }[] {
  return [
    { key: "moment", value: e.moment },
    { key: "table", value: e.table },
    { key: "hand", value: e.hand },
    { key: "points", value: e.points === null ? "not shown" : String(e.points) },
    { key: "move_bps", value: e.moveBps === null ? "n/a" : String(e.moveBps) },
    { key: "network", value: "devnet" },
  ];
}
export const cardName = (m: MomentId) => `Bluffex · ${MOMENTS[m].name}`;

/** A practice hand in the same public shape, the hero standing in as "you". Practice moments
 *  are shown on this device, labelled, and can never be minted: no chain saw the hand. */
export const PRACTICE_WALLET = "practice-you";
export function practiceHand(v: {
  handNumber: number;
  heroSeat: number | null;
  seats: ({ isBot: boolean; revealed: [number, number] | null; cashedOut?: "flop" | "turn" | null } | null)[];
  result: { kind: string; winners: number[] } | null;
  prices: Record<"p0" | "p1" | "p2" | "p3", { price: number } | null>;
}): { hand: PublicHand; seats: SeatNow[] } | null {
  if (!v.result || v.heroSeat === null) return null;
  const end = v.result.kind === "void" ? 3 : v.result.kind === "foldWin" ? 2 : 1;
  let dealtIn = 0, winners = 0, revealed = 0;
  const players: string[] = [], cards: number[][] = [], seats: SeatNow[] = [], locks: number[] = [];
  v.seats.forEach((s, i) => {
    const w = !s ? "" : i === v.heroSeat ? PRACTICE_WALLET : `practice-seat-${i}`;
    players.push(w);
    seats.push({ wallet: w, isBot: !!s && i !== v.heroSeat ? true : false });
    if (s) dealtIn |= 1 << i;
    if (s?.revealed) (revealed |= 1 << i), cards.push([s.revealed[0], s.revealed[1]]);
    else cards.push([0, 0]);
    locks.push(s?.revealed ? (s.cashedOut === "flop" ? 1 : s.cashedOut === "turn" ? 2 : 0) : 0);
  });
  for (const w of v.result.winners) winners |= 1 << w;
  const price = (k: "p0" | "p1" | "p2" | "p3") => BigInt(v.prices[k]?.price ?? 0);
  return { hand: { table: "practice", handNumber: BigInt(v.handNumber), end, dealtIn, winners, revealed, players, cards, prices: [price("p0"), price("p1"), price("p2"), price("p3")], locks }, seats };
}
