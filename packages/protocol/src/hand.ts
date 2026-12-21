// Pure views of public state. The program decides everything; these only say what it
// will accept or do next.
import type { PublicKey } from "@solana/web3.js";
import type { Config, Hand, PlayerLedger, Seat, Table } from "./accounts.ts";
import { isNobody } from "./util.ts";

export const NOBODY = 255;
export const STATE = { WAITING: 0, SEEDING: 1, DEALING: 2, BETTING: 3, CAPTURE: 4, REVEAL: 5, FOLD_WIN: 6, SETTLED: 7 } as const;
export const STATE_NAMES = ["waiting", "seeding", "dealing", "betting", "capture", "reveal", "fold_win", "settled"] as const;
export const END_NAMES = ["none", "showdown", "fold_win", "void"] as const;
export const ACTION_TIMEOUT = 0x80;
export const ACTION_NAMES = ["none", "fold", "check", "call", "bet", "raise"] as const;
export type ActionKind = "fold" | "check" | "call" | "bet" | "raise";

export const has = (mask: number, seat: number) => (mask & (1 << seat)) !== 0;
export const seatsOf = (mask: number) => [0, 1, 2, 3].filter((s) => has(mask, s));
export const active = (h: Hand) => h.dealtIn & ~h.folded;
export const betweenHands = (h: Hand) => h.state === STATE.WAITING || h.state === STATE.SETTLED;

export interface LegalActions { fold: boolean; check: boolean; call: bigint | null; bet: bigint | null; raise: bigint | null }
/** Doc 02, "Betting". `call` is what it costs; `bet` and `raise` are the round's new total. */
export function legalActions(t: Table, h: Hand, seat: number): LegalActions {
  if (h.state !== STATE.BETTING || h.actor !== seat) return { fold: false, check: false, call: null, bet: null, raise: null };
  const toCall = h.currentBet - h.committedRound[seat];
  const total = h.currentBet + (h.street < 2 ? t.limits.smallBet : t.limits.bigBet);
  const opened = h.betsThisRound > 0;
  return { fold: true, check: toCall === 0n, call: toCall > 0n ? toCall : null, bet: opened ? null : total, raise: opened && h.betsThisRound < t.limits.maxBetsPerRound ? total : null };
}

/** Where a wallet sits, agreed between its private ledger and the public table. */
export type SeatState =
  | { at: "nowhere" }
  | { at: "another_table"; table: PublicKey }
  | { at: "here"; seat: number; info: Seat; inHand: boolean; canSitIn: boolean; missingChips: bigint }
  /** The two disagree: one of them was read before the last change. Read again. */
  | { at: "unclear" };
export function seatState(ledger: PlayerLedger, key: PublicKey, t: Table, h: Hand): SeatState {
  const seat = t.seats.findIndex((s) => s.wallet.equals(ledger.wallet));
  if (isNobody(ledger.table)) return seat < 0 ? { at: "nowhere" } : { at: "unclear" };
  if (!ledger.table.equals(key)) return seat < 0 ? { at: "another_table", table: ledger.table } : { at: "unclear" };
  if (seat !== ledger.seat) return { at: "unclear" };
  const info = t.seats[seat];
  return {
    at: "here", seat, info, inHand: holds(h, seat), canSitIn: info.satOut && info.stack >= t.limits.minToDeal,
    missingChips: info.stack < t.limits.stack ? t.limits.stack - info.stack : 0n,
  };
}
/** `Hand::holds`: the seat cannot leave or top up now (G15). */
export function holds(h: Hand, seat: number): boolean {
  if (h.state === STATE.SEEDING || h.state === STATE.DEALING) return has(h.submitted, seat);
  return !betweenHands(h) && has(h.dealtIn, seat);
}

export const eligibleSeats = (t: Table) => t.seats.flatMap((s, i) => (!isNobody(s.wallet) && !s.satOut && s.stack >= t.limits.minToDeal ? [i] : []));

export type Step = "start_hand" | "idle" | "request_deal" | "give_up_seeding" | "deal_timed_out" | "action_timed_out" | "capture" | "void" | "settle";
/** What `advance` would do at `now` (chain time); null if nothing. Mirrors `Advance::due`. */
export function dueStep(c: Pick<Config, "paused">, t: Table, h: Hand, now: number, feedTime: number | null): Step | null {
  const late = now >= h.deadline;
  switch (h.state) {
    case STATE.WAITING:
    case STATE.SETTLED: {
      if (!late) return null;
      const ready = !c.paused && !t.closed && !isNobody(t.crank) && t.permissions === 0xff && eligibleSeats(t).length >= 2;
      return ready ? "start_hand" : h.state === STATE.SETTLED ? "idle" : null;
    }
    case STATE.SEEDING:
      if (!late && h.submitted !== h.eligible) return null;
      return seatsOf(h.submitted).length < 2 || now >= h.deadline + 15 ? "give_up_seeding" : "request_deal";
    case STATE.DEALING: return late ? "deal_timed_out" : null;
    case STATE.BETTING: return late ? "action_timed_out" : null;
    case STATE.CAPTURE:
      if (late) return "void";
      return feedTime !== null && feedTime >= h.target && feedTime <= h.target + 1 ? "capture" : null;
    case STATE.REVEAL: return late || h.revealed === active(h) ? "settle" : null;
    case STATE.FOLD_WIN: return "settle";
    default: return null;
  }
}

/** Which `advance` step turned `a` into `b`; null if a player or the VRF callback did. */
export function stepBetween(a: Hand, b: Hand): Step | null {
  if (a.state === STATE.SETTLED && b.state === STATE.WAITING) return "idle";
  if (b.handNumber > a.handNumber) return "start_hand";
  if (a.state === STATE.SEEDING && b.state === STATE.DEALING) return "request_deal";
  if (a.state === STATE.SEEDING && b.state === STATE.WAITING) return "give_up_seeding";
  if (a.state === STATE.DEALING && (b.state === STATE.SEEDING || b.state === STATE.WAITING)) return "deal_timed_out";
  if (a.state === STATE.CAPTURE && b.state === STATE.SETTLED) return "void";
  if (a.state === STATE.CAPTURE && b.prices.some((p, i) => p !== a.prices[i])) return "capture";
  if ((a.state === STATE.REVEAL || a.state === STATE.FOLD_WIN) && b.state === STATE.SETTLED) return "settle";
  if (a.state === STATE.BETTING && a.actor < 4 && b.lastActions[a.actor] & ACTION_TIMEOUT && a.actor !== b.actor) return "action_timed_out";
  return null;
}
