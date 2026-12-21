// The player's side of sealed cards (doc 03, G9). Cards and salts exist only in memory.
import { ristretto255 } from "@noble/curves/ed25519.js";
import type { PublicKey } from "@solana/web3.js";
import type { Hand, HoleCards } from "./accounts.ts";
import { ascii, concat, equalBytes, randomBytes, sha256, u64 } from "./util.ts";

const { Point } = ristretto255;
const TAG_PAD = ascii("bluffex/v1/pad__");
const TAG_OPEN = ascii("bluffex/v1/open_");
const TAG_LOCK = ascii("bluffex/v1/lock_");

/** Cash Out choices inside a lock commitment (doc 03, "Cash Out"). */
export const CHOICE_HOLD = 0;
export const CHOICE_LOCK = 1;

/** `H(TAG_LOCK ‖ table ‖ hand_number ‖ seat ‖ street ‖ seq ‖ choice ‖ salt)`: street 1 flop,
 *  2 turn; `seq` the seat's action count on that street; the 30-byte salt hides the choice. */
export function lockCommitment(table: PublicKey, handNumber: bigint, seat: number, street: number, seq: number, choice: number, salt: Uint8Array): Uint8Array {
  if (salt.length !== 30) throw new Error("not a salt");
  return sha256(TAG_LOCK, table.toBytes(), u64(handNumber), Uint8Array.of(seat, street, seq, choice), salt);
}

/** What the client sends with its next action: on the flop and the turn a fresh commitment
 *  to `choice` with the stored action count + 1; 32 zeros on the other streets (ignored).
 *  The same work and the same size for hold and lock. */
export function lockCommitFor(table: PublicKey, hand: Hand, seat: number, choice: number, salt: Uint8Array | null): Uint8Array {
  if (hand.street !== 1 && hand.street !== 2) return new Uint8Array(32);
  // No salt: only a fold may do this (`Player.act` refuses the rest), because a commitment to
  // random bytes can never be opened, and the seat would be mucked. Still 32 random bytes,
  // never zeros: those are the clock's, and would mark the action.
  if (!salt) return randomBytes(32);
  const seq = (hand.lockSeqs[hand.street - 1]?.[seat] ?? 0) + 1;
  if (seq > 255) throw new Error("too many actions on one street");
  return lockCommitment(table, hand.handNumber, seat, hand.street, seq, choice, salt);
}

/** The seat's own flop and turn choices, read back from the public commitments with its
 *  private salt, so a reload never loses a lock: zeros open as hold. Null if a commitment
 *  opens as neither (it was made with a wrong count or salt): such a seat cannot reveal. */
export function recoverChoices(table: PublicKey, hand: Hand, seat: number, salt: Uint8Array): [number, number] | null {
  const out: number[] = [];
  for (const k of [0, 1]) {
    const stored = hand.lockCommits[k]?.[seat];
    const seq = hand.lockSeqs[k]?.[seat] ?? 0;
    if (!stored || stored.every((b) => b === 0)) {
      out.push(CHOICE_HOLD);
      continue;
    }
    const found = [CHOICE_HOLD, CHOICE_LOCK].find((c) => equalBytes(lockCommitment(table, hand.handNumber, seat, k + 1, seq, c, salt), stored));
    if (found === undefined) return null;
    out.push(found);
  }
  return [out[0], out[1]];
}

export interface OpenedHand { cards: [number, number]; salt: Uint8Array }

export class SealKey {
  readonly publicKey: Uint8Array;
  readonly #scalar: bigint;
  readonly #secret: Uint8Array;

  private constructor(secret: Uint8Array) {
    if (secret.length !== 32 || secret[31] > 0x0f) throw new Error("not a sealing secret");
    this.#secret = Uint8Array.from(secret);
    this.#scalar = BigInt("0x" + Array.from(secret).reverse().map((b) => b.toString(16).padStart(2, "0")).join(""));
    this.publicKey = Point.BASE.multiply(this.#scalar).toBytes();
  }
  static generate(): SealKey {
    const secret = randomBytes(32);
    secret[31] &= 0x0f; // below 2^252, so below the group order
    return new SealKey(secret);
  }
  /** The key must outlive a reload, or the player cannot open the hand they are in. */
  static fromSecret(secret: Uint8Array): SealKey {
    return new SealKey(secret);
  }
  /** For the player's own storage only. Never log it or send it anywhere. */
  exportSecret(): Uint8Array {
    return Uint8Array.from(this.#secret);
  }

  /** Null if the sealed hand does not match the public commitment `open`. */
  open(table: PublicKey, cards: HoleCards, open: Uint8Array): OpenedHand | null {
    const at = concat(table.toBytes(), u64(cards.handNumber), Uint8Array.of(cards.seat));
    let shared: Uint8Array;
    try {
      shared = Point.fromBytes(cards.ephemeralKey).multiply(this.#scalar).toBytes();
    } catch {
      return null; // an empty account
    }
    const pad = sha256(TAG_PAD, shared, cards.ephemeralKey, this.publicKey, at);
    const plain = pad.map((b, i) => b ^ cards.sealed[i]);
    if (!equalBytes(sha256(TAG_OPEN, at, plain), open)) return null;
    const [a, b] = new Int8Array(plain.slice(0, 2).buffer);
    return { cards: [a, b], salt: plain.slice(2) };
  }
}
