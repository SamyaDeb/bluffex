// Decoders. Numbers that count money or hands are `bigint`; unix times are `number`.
import * as anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import { Buffer } from "buffer";
import idl from "../idl/market_holdem.json" with { type: "json" };
import { equalBytes, readI64, readU64 } from "./util.ts";

let made: anchor.BorshCoder | null = null;
/** Anchor's Borsh library expects Node's global `Buffer`. A browser has none, so it is
 *  provided on first use; importing the package changes nothing. */
export function coder(): anchor.BorshCoder {
  (globalThis as { Buffer?: typeof Buffer }).Buffer ??= Buffer;
  return (made ??= new anchor.BorshCoder(idl as unknown as anchor.Idl));
}

export interface Limits { stack: bigint; minToDeal: bigint; smallBlind: bigint; bigBlind: bigint; smallBet: bigint; bigBet: bigint; maxBetsPerRound: number; rakeBps: number; rakeCap: bigint }
export interface Timers { entropy: number; retry: number; deal: number; action: number; reveal: number; settled: number; evict: number }
export interface Config { admin: PublicKey; botOperator: PublicKey; mint: PublicKey; validator: PublicKey; oracleQueue: PublicKey; limits: Limits; timers: Timers; paused: boolean }
export interface Seat { wallet: PublicKey; session: PublicKey; sealKey: Uint8Array; stack: bigint; isBot: boolean; satOut: boolean; satOutSince: number; timeouts: number; missed: number }
export interface Table { id: bigint; host: PublicKey; botsAllowed: boolean; closed: boolean; limits: Limits; timers: Timers; seats: Seat[]; button: number; permissions: number; crank: PublicKey }
export interface LastResult {
  handNumber: bigint; end: number; dealtIn: number; players: PublicKey[]; prices: bigint[]; contributions: bigint[]; pot: bigint; rake: bigint; revealed: number; cards: number[][];
  scores: bigint[]; winners: number; payouts: bigint[]; refunds: bigint[];
  /** Cash Out street of revealed seats: 0 none, 1 flop, 2 turn. Always 0 for other seats. */
  locks: number[];
}
export interface Hand {
  table: PublicKey; handNumber: bigint; state: number; deadline: number; requestNo: bigint; failedDeals: number; eligible: number; submitted: number; dealtIn: number; folded: number; acted: number;
  sitOut: number; button: number; smallBlindSeat: number; bigBlindSeat: number; street: number; actor: number; currentBet: bigint; betsThisRound: number; committedHand: bigint[]; committedRound: bigint[];
  lastActions: number[]; uncalledSeat: number; uncalledAmount: bigint; target: number; prices: bigint[]; publishTimes: number[]; commitment: Uint8Array; open: Uint8Array[]; revealed: number; cards: number[][];
  /** Cash Out commitments [street 0 flop, 1 turn][seat], 32 bytes each; zeros for none or the clock. */
  lockCommits: Uint8Array[][];
  /** Action count each stored commitment was made with, [street][seat]. */
  lockSeqs: number[][];
  /** Opened lock street of seats that have revealed. */
  locks: number[];
  lastResult: LastResult;
}
export interface HandRecord { table: PublicKey; handNumber: bigint; net: bigint }
export interface PlayerLedger { wallet: PublicKey; session: PublicKey; available: bigint; table: PublicKey; seat: number; history: HandRecord[]; historyNext: number }
export interface HoleCards { table: PublicKey; seat: number; handNumber: bigint; ephemeralKey: Uint8Array; sealed: Uint8Array }
export interface HouseLedger { accrued: bigint; swept: bigint }
export interface DepositTicket { wallet: PublicKey; nonce: bigint; amount: bigint; consumed: boolean }
export interface WithdrawalRequest { wallet: PublicKey; nonce: bigint; amount: bigint; paid: boolean }
export interface RakeSweep { nonce: bigint; amount: bigint; paid: boolean }
/** A place in the season; a free one has the all-zero wallet. */
export interface SeasonPlayer { wallet: PublicKey; net: bigint; hands: number; seen: number }
export interface Season { clock: number; turnedAway: number; players: SeasonPlayer[] }
export interface Accounts {
  Config: Config; Table: Table; Hand: Hand; PlayerLedger: PlayerLedger; HoleCards: HoleCards; HouseLedger: HouseLedger;
  DepositTicket: DepositTicket; WithdrawalRequest: WithdrawalRequest; RakeSweep: RakeSweep; Season: Season;
}

const TIMES = new Set(["deadline", "target", "publishTimes", "satOutSince"]);
const BYTES = new Set(["sealKey", "ephemeralKey", "sealed", "commitment", "open", "lockCommits"]);
const camel = (s: string) => s.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
function convert(value: any, name: string): any {
  if (anchor.BN.isBN(value)) return TIMES.has(name) ? value.toNumber() : BigInt(value.toString());
  if (value === null || typeof value !== "object" || value instanceof PublicKey) return value;
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    const list = Array.from(value as ArrayLike<any>);
    return BYTES.has(name) && list.every((x) => typeof x === "number") ? Uint8Array.from(list) : list.map((x) => convert(x, name));
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [camel(k), convert(v, camel(k))]));
}

/** Throws if the data is not an account of this type. */
export function decode<K extends keyof Accounts>(type: K, data: Uint8Array): Accounts[K] {
  return convert(coder().accounts.decode(type, Buffer.from(data)), type);
}
export function discriminator(type: keyof Accounts): Uint8Array {
  return Uint8Array.from(idl.accounts.find((a) => a.name === type)!.discriminator);
}
export const isAccount = (type: keyof Accounts, data: Uint8Array) => equalBytes(data.subarray(0, 8), discriminator(type));

// ---------- accounts of other programs ----------

export interface SessionToken { authority: PublicKey; targetProgram: PublicKey; sessionSigner: PublicKey; feePayer: PublicKey; validUntil: number }
/** `SessionTokenV2` of the session-keys program. */
export function decodeSessionToken(data: Uint8Array): SessionToken {
  const key = (n: number) => new PublicKey(data.slice(8 + 32 * n, 40 + 32 * n));
  return { authority: key(0), targetProgram: key(1), sessionSigner: key(2), feePayer: key(3), validUntil: Number(readI64(data, 136)) };
}

/** A Hydra crank: calls it has left (2^64-1 for "until cancelled") and calls made. */
export const decodeCrank = (data: Uint8Array) => ({ remaining: readU64(data, 80), executed: readU64(data, 96) });

/** MagicBlock's SOL/USD feed. The stored exponent is wrong; it is -8 (doc 05). */
export function decodeFeed(data: Uint8Array): { price: bigint; publishTime: number } {
  return { price: readI64(data, 73), publishTime: Number(readI64(data, 93)) };
}
export const decodeClock = (data: Uint8Array) => ({ slot: readU64(data, 0), unixTimestamp: Number(readI64(data, 32)) });
