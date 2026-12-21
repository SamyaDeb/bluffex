// Dev-only TypeScript model of the doc 02 rules, used by the mock engine and the
// design prototype. The real rules live in the on-chain program; the production
// client never decides legality, scores or payouts.

import { clockwiseFrom, handValue } from "@/game/table";
import type { ActionKind, Card, LastAction, LegalActions, PriceKey, Street } from "@/game/types";

export const USDC = 1_000_000;

export interface Config {
  stack: number;
  minToDeal: number;
  smallBlind: number;
  bigBlind: number;
  smallBet: number;
  bigBet: number;
  maxBetsPerRound: number;
  rakeBps: number;
  rakeCap: number;
}

export const DEFAULT_CONFIG: Config = {
  stack: 30 * USDC,
  minToDeal: 24 * USDC,
  smallBlind: USDC / 2,
  bigBlind: USDC,
  smallBet: USDC,
  bigBet: 2 * USDC,
  maxBetsPerRound: 4,
  rakeBps: 500,
  rakeCap: USDC,
};

export const STREETS: Street[] = ["preflop", "flop", "turn", "river"];

export interface PlayerState {
  seat: number;
  folded: boolean;
  committedHand: number;
  committedRound: number;
  acted: boolean;
  last: LastAction | null;
}

export type HandPhase =
  | "betting" // a betting round is open
  | "capture" // waiting for the next price capture (betting closed)
  | "showdown"
  | "foldWin"
  | "void";

export interface HandState {
  config: Config;
  seats: number[]; // dealt-in seats, ascending
  button: number;
  sbSeat: number;
  bbSeat: number;
  players: Record<number, PlayerState>;
  street: Street;
  phase: HandPhase;
  /** Seat to act, or null when betting is closed. */
  actor: number | null;
  currentBet: number; // highest committedRound this round
  betsThisRound: number;
  prices: Record<PriceKey, number | null>;
  /** Uncalled amount returned on a fold win. */
  uncalled: { seat: number; amount: number } | null;
}

export interface Settlement {
  end: "showdown" | "foldWin" | "void";
  contributions: Record<number, number>;
  pot: number;
  rake: number;
  scores: Record<number, number>; // showdown only: net × (P_lock − P0), P3 with no lock
  /** Cash Out street of revealed seats that locked (1 flop, 2 turn). Nobody else's is shown. */
  locks: Record<number, LockStreet>;
  revealedSeats: number[];
  winners: number[]; // clockwise from the left of the button
  payouts: Record<number, number>;
  refunds: Record<number, number>;
  net: Record<number, number>;
  oddUnitTo: number | null;
}

// ---------- Cash Out (doc 02) ----------

/** 0 none, 1 locked at the flop price P1, 2 locked at the turn price P2. */
export type LockStreet = 0 | 1 | 2;
export const LOCK_NONE = 0, LOCK_FLOP = 1, LOCK_TURN = 2;

/** The earliest street locked on, from the opened flop and turn choices. */
export function earliestLock(choices: [boolean, boolean]): LockStreet {
  return choices[0] ? LOCK_FLOP : choices[1] ? LOCK_TURN : LOCK_NONE;
}

/** The price a seat's score runs to: the lock street's price, else the close. */
export function endPrice(prices: Record<PriceKey, number | null>, lock: number): number | null {
  if (lock === LOCK_FLOP) return prices.p1;
  if (lock === LOCK_TURN) return prices.p2;
  if (lock === LOCK_NONE) return prices.p3;
  throw new Error("invalid lock");
}

// ---------- seat order helpers ----------

export function nextSeat(seats: number[], from: number): number {
  return clockwiseFrom(seats, from)[0];
}

export function blindsFor(seats: number[], button: number) {
  if (seats.length === 2) {
    const other = seats.find((s) => s !== button)!;
    return { sb: button, bb: other };
  }
  const sb = nextSeat(seats, button);
  const bb = nextSeat(seats, sb);
  return { sb, bb };
}

// ---------- hand lifecycle ----------

export function startHand(config: Config, seats: number[], button: number): HandState {
  const sorted = [...seats].sort((a, b) => a - b);
  const { sb, bb } = blindsFor(sorted, button);
  const players: Record<number, PlayerState> = {};
  for (const s of sorted) {
    players[s] = { seat: s, folded: false, committedHand: 0, committedRound: 0, acted: false, last: null };
  }
  const post = (s: number, amt: number, kind: "sb" | "bb") => {
    players[s].committedHand += amt;
    players[s].committedRound += amt;
    players[s].last = { kind, amount: amt };
  };
  post(sb, config.smallBlind, "sb");
  post(bb, config.bigBlind, "bb");
  const firstActor = sorted.length === 2 ? sb : nextSeat(sorted, bb);
  return {
    config,
    seats: sorted,
    button,
    sbSeat: sb,
    bbSeat: bb,
    players,
    street: "preflop",
    phase: "betting",
    actor: firstActor,
    currentBet: config.bigBlind,
    betsThisRound: 1, // the big blind counts as the first bet
    prices: { p0: null, p1: null, p2: null, p3: null },
    uncalled: null,
  };
}

export function activeSeats(h: HandState): number[] {
  return h.seats.filter((s) => !h.players[s].folded);
}

export function betSize(h: HandState): number {
  return h.street === "turn" || h.street === "river" ? h.config.bigBet : h.config.smallBet;
}

export function pot(h: HandState): number {
  return h.seats.reduce((sum, s) => sum + h.players[s].committedHand, 0);
}

export function legalActions(h: HandState, seat: number): LegalActions {
  const none: LegalActions = { fold: false, check: false, call: null, bet: null, raise: null };
  if (h.phase !== "betting" || h.actor !== seat) return none;
  const p = h.players[seat];
  const toCall = h.currentBet - p.committedRound;
  const size = betSize(h);
  return {
    fold: true,
    check: toCall === 0,
    call: toCall > 0 ? toCall : null,
    bet: h.betsThisRound === 0 ? size : null,
    raise: h.betsThisRound > 0 && h.betsThisRound < h.config.maxBetsPerRound ? h.currentBet + size : null,
  };
}

export class IllegalAction extends Error {}

function clone(h: HandState): HandState {
  const players: Record<number, PlayerState> = {};
  for (const s of h.seats) players[s] = { ...h.players[s] };
  return { ...h, players, prices: { ...h.prices } };
}

/** Apply one action by the current actor. Returns the new state and the chips added. */
export function applyAction(h0: HandState, seat: number, kind: ActionKind, opts: { timeout?: boolean } = {}): { state: HandState; add: number } {
  const legal = legalActions(h0, seat);
  const h = clone(h0);
  const p = h.players[seat];
  let add = 0;
  switch (kind) {
    case "fold":
      if (!legal.fold) throw new IllegalAction("fold");
      p.folded = true;
      p.last = { kind: opts.timeout ? "timeout-fold" : "fold", amount: 0 };
      break;
    case "check":
      if (!legal.check) throw new IllegalAction("check");
      p.last = { kind: opts.timeout ? "timeout-check" : "check", amount: 0 };
      break;
    case "call":
      if (legal.call === null) throw new IllegalAction("call");
      add = legal.call;
      p.last = { kind: "call", amount: add };
      break;
    case "bet":
    case "raise": {
      const target = kind === "bet" ? legal.bet : legal.raise;
      if (target === null) throw new IllegalAction(kind);
      add = target - p.committedRound;
      h.currentBet = target;
      h.betsThisRound += 1;
      for (const s of h.seats) if (s !== seat) h.players[s].acted = false;
      p.last = { kind, amount: target };
      break;
    }
  }
  p.committedHand += add;
  p.committedRound += add;
  p.acted = true;

  const active = activeSeats(h);
  if (active.length === 1) {
    // Fold win: return the uncalled part of the winner's bet.
    const w = active[0];
    const others = h.seats.filter((s) => s !== w).map((s) => h.players[s].committedRound);
    const matched = Math.max(0, ...others);
    const excess = h.players[w].committedRound - matched;
    if (excess > 0) {
      h.players[w].committedHand -= excess;
      h.players[w].committedRound -= excess;
      h.uncalled = { seat: w, amount: excess };
    }
    h.phase = "foldWin";
    h.actor = null;
    return { state: h, add };
  }

  const roundDone = active.every((s) => h.players[s].acted && h.players[s].committedRound === h.currentBet);
  if (roundDone) {
    h.actor = null;
    h.phase = h.street === "river" ? "showdown" : "capture";
  } else {
    h.actor = clockwiseFrom(active, seat)[0];
  }
  return { state: h, add };
}

/** The price that betting closed on and the street that comes next. */
export function nextCapture(h: HandState): PriceKey | null {
  if (h.phase !== "capture") return null;
  if (h.street === "preflop") return h.prices.p0 === null ? "p0" : "p1";
  if (h.street === "flop") return "p2";
  if (h.street === "turn") return "p3";
  return null;
}

/**
 * Write a captured price. After pre-flop, P0 then P1 are captured; P1 opens flop
 * betting, P2 the turn, P3 (close) the river.
 */
export function capturePrice(h0: HandState, key: PriceKey, price: number): HandState {
  if (h0.prices[key] !== null) return h0; // write-once: repeat is a no-op
  const h = clone(h0);
  h.prices[key] = price;
  if (key === "p0") return h; // betting stays closed; the flop window starts
  const street: Street = key === "p1" ? "flop" : key === "p2" ? "turn" : "river";
  h.street = street;
  h.phase = "betting";
  h.currentBet = 0;
  h.betsThisRound = 0;
  for (const s of h.seats) {
    h.players[s].committedRound = 0;
    h.players[s].acted = false;
    if (!h.players[s].folded) h.players[s].last = null;
  }
  h.actor = clockwiseFrom(activeSeats(h), h.button)[0];
  return h;
}

export function voidHand(h0: HandState): HandState {
  const h = clone(h0);
  h.phase = "void";
  h.actor = null;
  return h;
}

export function rakeFor(h: HandState, potAmount: number): number {
  if (h.prices.p1 === null) return 0; // no flop, no drop
  return Math.min(Math.floor((potAmount * h.config.rakeBps) / 10_000), h.config.rakeCap);
}

/** `locks` is where each seat cashed out; read only for seats that reveal at showdown. */
export function settle(h: HandState, cards: Partial<Record<number, [Card, Card]>>, locks: Partial<Record<number, number>> = {}): Settlement {
  const contributions: Record<number, number> = {};
  for (const s of h.seats) contributions[s] = h.players[s].committedHand;
  const potAmount = pot(h);
  const base: Settlement = {
    end: h.phase === "void" ? "void" : h.phase === "foldWin" ? "foldWin" : "showdown",
    contributions,
    pot: potAmount,
    rake: 0,
    scores: {},
    locks: {},
    revealedSeats: [],
    winners: [],
    payouts: {},
    refunds: {},
    net: {},
    oddUnitTo: null,
  };

  const order = clockwiseFrom(h.seats, h.button);
  // A seat still in at showdown without cards did not reveal: it is mucked and cannot win.
  const shown = h.phase === "showdown" ? order.filter((s) => !h.players[s].folded && cards[s]) : [];

  if (h.phase === "void" || (h.phase === "showdown" && shown.length === 0)) {
    for (const s of h.seats) {
      base.refunds[s] = contributions[s];
      base.net[s] = 0;
    }
    return { ...base, end: "void" };
  }

  let winners: number[];
  if (h.phase === "foldWin") {
    winners = activeSeats(h);
  } else {
    if (h.phase !== "showdown" || h.prices.p0 === null || h.prices.p3 === null) throw new Error("not at showdown");
    for (const s of shown) {
      const lock = locks[s] ?? LOCK_NONE;
      const end = endPrice(h.prices, lock);
      if (end === null) throw new Error("not at showdown");
      base.scores[s] = handValue(cards[s]!) * (end - h.prices.p0);
      if (lock !== LOCK_NONE) base.locks[s] = lock as LockStreet;
    }
    const best = Math.max(...shown.map((s) => base.scores[s]));
    winners = shown.filter((s) => base.scores[s] === best);
    base.revealedSeats = shown;
  }

  const rake = rakeFor(h, potAmount);
  const prize = potAmount - rake;
  const share = Math.floor(prize / winners.length);
  const remainder = prize - share * winners.length;
  for (const w of winners) base.payouts[w] = share;
  if (remainder > 0) {
    base.payouts[winners[0]] += remainder;
    base.oddUnitTo = winners[0];
  }
  for (const s of h.seats) base.net[s] = (base.payouts[s] ?? 0) - contributions[s];
  return { ...base, rake, winners };
}
