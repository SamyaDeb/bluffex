// Program state → the view the table renders. Pure, and the only place that reads Table
// and Hand for the screen. It decides nothing: legal actions come from the protocol
// package, scores, payouts and refunds from `last_result`, prices from `Hand`. Times on
// the chain are whole unix seconds; `offsetMs` is chain time minus this machine's.
import type { PublicKey } from "@solana/web3.js";
import { ACTION_NAMES, ACTION_TIMEOUT, betweenHands, eligibleSeats, has, isNobody, legalActions, NOBODY, recoverChoices, seatsOf, STATE, TableKeys, type Hand, type Table } from "@bluffex/protocol";
import { lockStreet } from "@/game/cashout";
import type { Card, CapturedPrice, HeroCashOut, LastAction, PriceKey, ResultView, SeatView, TableStage, TableView, WindowView } from "@/game/types";

export interface ChainInput {
  table: Table;
  hand: Hand;
  /** The viewer's wallet; null for a spectator. */
  me: PublicKey | null;
  /** The viewer's own cards for `hand`, opened in this browser; null if none. */
  cards: readonly [number, number] | null;
  /** The salt opened with those cards: reads the viewer's own Cash Out back from the public
   *  commitments. Never leaves this browser. */
  salt?: Uint8Array | null;
  /** The viewer asked to lock with their next action on this street. */
  armed?: boolean;
  offsetMs: number;
  names?: (seat: number, wallet: PublicKey, isBot: boolean) => string;
}

const STREETS = ["preflop", "flop", "turn", "river"] as const;
const PRICE_KEYS: PriceKey[] = ["p0", "p1", "p2", "p3"];
const WINDOW_LABEL = { p1: "FLOP", p2: "TURN", p3: "RIVER" } as const;
const n = (x: bigint) => Number(x);

export const shortWallet = (w: PublicKey) => {
  const s = w.toBase58();
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
};
const defaultName = (seat: number, wallet: PublicKey, isBot: boolean) => (isBot ? `Bot ${seat + 1}` : shortWallet(wallet));

/** A hand is in play from the deal until it is settled. */
export const inPlay = (h: Hand) => h.state >= STATE.BETTING && h.state <= STATE.FOLD_WIN;
/** `last_result` belongs to the hand on the table only once that hand is settled. */
const settledResult = (h: Hand) => h.state === STATE.SETTLED && h.lastResult.handNumber === h.handNumber && h.lastResult.end !== 0;

export function stageOf(h: Hand): TableStage {
  switch (h.state) {
    case STATE.BETTING:
    case STATE.REVEAL:
    case STATE.FOLD_WIN:
      return "betting";
    case STATE.CAPTURE:
      return "window";
    case STATE.SETTLED:
      if (!settledResult(h)) return "waiting";
      return h.lastResult.end === 3 ? "void" : h.lastResult.end === 2 ? "foldWin" : "showdown";
    default:
      return "waiting"; // Waiting, Seeding and Dealing: no cards on the table yet
  }
}

function lastAction(h: Hand, seat: number): LastAction | null {
  const raw = h.lastActions[seat], name = ACTION_NAMES[raw & ~ACTION_TIMEOUT];
  const round = n(h.committedRound[seat]);
  if (!name || name === "none") {
    if (h.street === 0 && h.state === STATE.BETTING) return seat === h.smallBlindSeat && round > 0 ? { kind: "sb", amount: round } : seat === h.bigBlindSeat && round > 0 ? { kind: "bb", amount: round } : null;
    return null;
  }
  if (raw & ACTION_TIMEOUT) return { kind: name === "fold" ? "timeout-fold" : "timeout-check", amount: 0 };
  return { kind: name as LastAction["kind"], amount: name === "fold" || name === "check" ? 0 : round };
}

function windowOf(h: Hand, offsetMs: number): WindowView | null {
  if (h.state !== STATE.CAPTURE) return null;
  const next = h.prices.findIndex((p) => p === 0n), local = (unix: number) => unix * 1000 - offsetMs;
  if (next < 0) return null;
  // P0 is taken one second after pre-flop ends and P1 five seconds after P0: one window.
  if (next === 0) return { key: "p1", label: "FLOP", startsAt: local(h.target - 1), endsAt: local(h.target + 5) };
  const key = PRICE_KEYS[next] as Exclude<PriceKey, "p0">, length = next === 1 ? 5 : 6;
  return { key, label: WINDOW_LABEL[key], startsAt: local(h.target - length), endsAt: local(h.target) };
}

function resultOf(h: Hand): ResultView | null {
  if (!settledResult(h)) return null;
  const r = h.lastResult, winners = seatsOf(r.winners), payouts: Record<number, number> = {}, refunds: Record<number, number> = {};
  for (const s of seatsOf(r.dealtIn)) {
    if (r.payouts[s] > 0n) payouts[s] = n(r.payouts[s]);
    if (r.refunds[s] > 0n) refunds[s] = n(r.refunds[s]);
  }
  const kind = r.end === 3 ? "void" : r.end === 2 ? "foldWin" : winners.length > 1 ? "split" : "showdown";
  return { kind, winners, payouts, refunds, rake: n(r.rake), pot: n(r.pot), uncalled: h.uncalledSeat !== NOBODY && h.uncalledAmount > 0n ? { seat: h.uncalledSeat, amount: n(h.uncalledAmount) } : null };
}

/** The viewer's own Cash Out: what the chain holds for their seat, opened with their salt. A
 *  lock shows only once its commitment is on chain (doc 02: shown as done only when seen). */
function heroCashOut(t: Table, h: Hand, seat: number, salt: Uint8Array | null | undefined, armed: boolean): HeroCashOut | null {
  if (seat < 0 || !salt || !inPlay(h) || !has(h.dealtIn, seat) || has(h.folded, seat)) return null;
  const street = h.state === STATE.BETTING && (h.street === 1 || h.street === 2) ? (h.street === 1 ? "flop" : "turn") : null;
  const price = street ? n(h.prices[h.street]) : null;
  const held = recoverChoices(new TableKeys(t.id).table, h, seat, salt) ?? [0, 0];
  const lock = held[0] ? 1 : held[1] ? 2 : 0;
  const lockedStreet = lockStreet(lock);
  return { street, price, armed: street !== null && armed, locked: lockedStreet ? { street: lockedStreet, price: n(h.prices[lock]) } : null };
}

export function toTableView(x: ChainInput): TableView {
  const { table: t, hand: h, offsetMs } = x, names = x.names ?? defaultName;
  const local = (unix: number) => unix * 1000 - offsetMs;
  const stage = stageOf(h), playing = inPlay(h), settled = settledResult(h), r = h.lastResult;
  const heroSeat = x.me ? t.seats.findIndex((s) => !isNobody(s.wallet) && s.wallet.equals(x.me!)) : -1;
  const p0 = settled ? r.prices[0] : h.prices[0], p3 = settled ? r.prices[3] : h.prices[3];

  const seats: (SeatView | null)[] = t.seats.map((s, i) => {
    if (isNobody(s.wallet)) return null;
    const dealt = (playing && has(h.dealtIn, i)) || (settled && has(r.dealtIn, i));
    // `revealed` keeps the last hand's bits until the next deal: only a hand in play counts.
    const shown = settled ? has(r.revealed, i) : playing && has(h.revealed, i);
    const cards = shown ? ((settled ? r.cards[i] : h.cards[i]) as [Card, Card]) : null;
    const score = settled && shown && p0 > 0n ? (Number(r.scores[i]) * 100) / Number(p0) : null;
    const payout = settled ? n(r.payouts[i]) + n(r.refunds[i]) : 0;
    return {
      seat: i,
      name: i === heroSeat ? "You" : names(i, s.wallet, s.isBot),
      isBot: s.isBot,
      isHero: i === heroSeat,
      stack: n(s.stack),
      status: s.satOut ? "sittingOut" : !dealt ? "waiting" : has(playing ? h.folded : 0, i) ? "folded" : "active",
      inHand: dealt,
      bet: playing && h.state === STATE.BETTING ? n(h.committedRound[i]) : 0,
      last: playing ? lastAction(h, i) : null,
      isActor: h.state === STATE.BETTING && h.actor === i,
      blind: playing && h.street === 0 && h.state === STATE.BETTING ? (h.smallBlindSeat === i ? "SB" : h.bigBlindSeat === i ? "BB" : null) : null,
      revealed: cards,
      scorePct: score,
      isWinner: settled && has(r.winners, i),
      payout,
      net: settled && has(r.dealtIn, i) ? payout - n(r.contributions[i]) : null,
      // Public only for a seat that revealed; the program writes nothing for anyone else.
      cashedOut: shown ? lockStreet(settled ? r.locks[i] : h.locks[i]) : null,
    };
  });

  const total = playing ? h.committedHand.reduce((a, b) => a + n(b), 0) : settled ? n(r.pot) : 0;
  const roundBets = playing && h.state === STATE.BETTING ? h.committedRound.reduce((a, b) => a + n(b), 0) : 0;
  const prices = {} as Record<PriceKey, CapturedPrice | null>;
  PRICE_KEYS.forEach((k, i) => {
    const p = settled ? r.prices[i] : playing ? h.prices[i] : 0n;
    prices[k] = p > 0n ? { price: Number(p), at: local(h.publishTimes[i] || h.target) } : null;
  });
  const heroIn = heroSeat >= 0 && (playing || settled) && has(playing ? h.dealtIn : r.dealtIn, heroSeat);
  const legal = heroSeat >= 0 ? legalActions(t, h, heroSeat) : null;
  const canStart = eligibleSeats(t).length >= 2 && !t.closed;

  return {
    id: t.id.toString(),
    handNumber: n(h.handNumber),
    maxSeats: 4,
    heroSeat: heroSeat >= 0 ? heroSeat : null,
    seats,
    button: h.handNumber > 0n ? h.button : t.button,
    stage,
    street: STREETS[h.street] ?? "preflop",
    actor: h.state === STATE.BETTING && h.actor !== NOBODY ? h.actor : null,
    actionDeadline: h.state === STATE.BETTING ? local(h.deadline) : null,
    window: windowOf(h, offsetMs),
    pot: total - roundBets,
    totalPot: total,
    prices,
    heroCards: heroIn && x.cards ? [x.cards[0], x.cards[1]] : null,
    heroLegal:
      legal && h.state === STATE.BETTING && h.actor === heroSeat
        ? { fold: legal.fold, check: legal.check, call: legal.call === null ? null : n(legal.call), bet: legal.bet === null ? null : n(legal.bet), raise: legal.raise === null ? null : n(legal.raise) }
        : null,
    result: resultOf(h),
    nextHandAt: betweenHands(h) && canStart ? local(h.deadline) : null,
    boardSource: "live",
    bigBlind: n(t.limits.bigBlind),
    heroCashOut: heroCashOut(t, h, heroSeat, x.salt, !!x.armed),
  };
}

/** What the player's own client must do now, read from public state. */
export type Chore = "entropy" | "open" | "reveal" | "record" | null;
export function choreFor(t: Table, h: Hand, seat: number, cardsOpenedFor: bigint | null, recorded: bigint | null): Chore {
  if (seat < 0) return null;
  if (h.state === STATE.SEEDING && has(h.eligible, seat) && !has(h.submitted, seat)) return "entropy";
  const mine = inPlay(h) && has(h.dealtIn, seat) && !has(h.folded, seat);
  if (mine && cardsOpenedFor !== h.handNumber) return "open";
  if (h.state === STATE.REVEAL && mine && !has(h.revealed, seat) && cardsOpenedFor === h.handNumber) return "reveal";
  const r = h.lastResult;
  if (betweenHands(h) && r.handNumber > 0n && has(r.dealtIn, seat) && r.players[seat].equals(t.seats[seat].wallet) && recorded !== r.handNumber) return "record";
  return null;
}
