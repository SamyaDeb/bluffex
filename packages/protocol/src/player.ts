// One function per player action. Each resolves only after the result was read back from
// the chain: a landed transaction alone is not shown as done.
import type { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { decode, discriminator, type Hand, type PlayerLedger, type Table } from "./accounts.ts";
import { ledgerKey, PROGRAM_ID, TableKeys } from "./addresses.ts";
import { CardsNotOpenError, GameError, NotSeenError } from "./errors.ts";
import { type ActionKind, has, seatState, type SeatState } from "./hand.ts";
import { asSession, type Authority, TableInstructions } from "./instructions.ts";
import type { Landed, Per, TxSigner } from "./rpc.ts";
import { CHOICE_HOLD, lockCommitFor, recoverChoices, type OpenedHand, type SealKey } from "./seal.ts";
import { randomBytes, sleep, waitFor } from "./util.ts";

/** Sends, then waits until `seen` finds the effect in account data. If the confirmation
 *  got lost but the effect is there, the action did happen. */
export async function act(per: Per, instructions: TransactionInstruction[], signers: TxSigner[], seen: () => Promise<boolean>): Promise<Landed> {
  let landed: Landed;
  try {
    landed = await per.send(instructions, signers);
  } catch (e) {
    if (e instanceof NotSeenError && (await waitFor(seen, 2_000, 100))) return { signature: e.signature, slot: 0, ms: 0 };
    throw e;
  }
  if (!(await waitFor(seen, 10_000, 40))) throw new NotSeenError(landed.signature);
  return landed;
}

export interface TableSnapshot { table: Table; hand: Hand; slot: number }

/** A player at one table. `per` is connected as the session key, or as the wallet. */
export class Player {
  readonly keys: TableKeys;
  readonly instructions: TableInstructions;
  private readonly by: Authority;
  constructor(readonly per: Per, readonly wallet: PublicKey, tableId: bigint, oracleQueue: PublicKey, readonly sealKey: SealKey) {
    const signer = per.signer;
    if (!signer) throw new Error("a player needs a signer");
    this.keys = new TableKeys(tableId);
    this.instructions = new TableInstructions(this.keys, oracleQueue);
    this.by = signer.publicKey.equals(wallet) ? { key: wallet, token: null } : asSession(signer.publicKey, wallet);
  }

  /** Table and hand from the same moment. */
  async snapshot(): Promise<TableSnapshot> {
    return readTable(this.per, this.keys);
  }
  async ledger(): Promise<PlayerLedger> {
    const l = await this.per.read("PlayerLedger", ledgerKey(this.wallet));
    if (!l) throw new Error("the ledger does not exist, or is not readable with this key");
    return l;
  }
  async seat(): Promise<SeatState> {
    for (let i = 0; ; i++) {
      const [ledger, { table, hand }] = [await this.ledger(), await this.snapshot()];
      const s = seatState(ledger, this.keys.table, table, hand);
      if (s.at !== "unclear" || i === 5) return s;
    }
  }
  private run(i: TransactionInstruction, seen: () => Promise<boolean>, also: TxSigner[] = []) {
    return act(this.per, [i], [this.per.signer!, ...also], seen);
  }
  private async seatIs(seat: number, check: (s: Table["seats"][number]) => boolean) {
    return check((await this.snapshot()).table.seats[seat]);
  }

  sit(seat: number) {
    return this.run(this.instructions.sit(seat, this.by, this.wallet, this.sealKey.publicKey), () => this.seatIs(seat, (s) => s.wallet.equals(this.wallet)));
  }
  /** The operator co-signs. Labels the seat as a bot for good. */
  sitBotInstruction(seat: number, botOperator: PublicKey) {
    return this.instructions.sitBot(seat, this.by, this.wallet, this.sealKey.publicKey, botOperator);
  }
  leave(seat: number) {
    return this.run(this.instructions.leave(seat, this.by, this.wallet), () => this.seatIs(seat, (s) => !s.wallet.equals(this.wallet)));
  }
  sitIn(seat: number) {
    return this.run(this.instructions.sitIn(seat, this.by), () => this.seatIs(seat, (s) => !s.satOut));
  }
  topUp(seat: number) {
    return this.run(this.instructions.topUp(seat, this.by, this.wallet), () => this.snapshot().then(({ table }) => table.seats[seat].stack >= table.limits.stack));
  }
  submitEntropy(seat: number, hand: Hand, bytes: Uint8Array = randomBytes(32)) {
    return this.run(this.instructions.submitEntropy(seat, this.by, bytes), async () => {
      const h = (await this.snapshot()).hand;
      return h.handNumber > hand.handNumber || (h.handNumber === hand.handNumber && has(h.submitted, seat));
    });
  }
  /** `hand` is the state the player decided on. Every action carries a Cash Out commitment
   *  (doc 03): to `choice` (hold unless the player asked to lock) with the seat's own salt.
   *  Hold and lock take the same path, the same work and the same bytes on the wire.
   *  On the flop and turn anything but a fold needs the opened cards: see `needsCards`. */
  act(hand: Hand, action: ActionKind, opened: OpenedHand | null, choice: number = CHOICE_HOLD) {
    if (!opened && needsCards(hand, action)) return Promise.reject(new CardsNotOpenError());
    const commit = lockCommitFor(this.keys.table, hand, hand.actor, choice, opened?.salt ?? null);
    return this.run(this.instructions.act(this.by, action, commit), async () => moved(hand, (await this.snapshot()).hand));
  }
  /** Opens this seat's own cards. Null if they are not (or no longer) there. */
  async openCards(seat: number, hand: Hand): Promise<OpenedHand | null> {
    const cards = await this.per.read("HoleCards", this.keys.cards[seat]);
    if (!cards || cards.handNumber !== hand.handNumber) return null;
    return this.sealKey.open(this.keys.table, cards, hand.open[seat]);
  }
  /** The same, trying again until `until` (this machine's clock, ms), at least once, or until
   *  `stop` says the turn is over. A failed or hanging read only costs time. */
  async openCardsBy(seat: number, hand: Hand, until: number, stop: () => boolean = () => false, everyMs = 200): Promise<OpenedHand | null> {
    do {
      const left = Math.max(until - Date.now(), 250);
      const opened = await Promise.race([this.openCards(seat, hand).catch(() => null), sleep(left).then(() => null)]);
      if (opened) return opened;
      if (stop() || Date.now() + everyMs >= until) return null;
      await sleep(everyMs);
    } while (!stop());
    return null;
  }
  /** Shows the cards and opens the seat's Cash Out choices, read back from the latest
   *  public commitments. Throws if they cannot be opened. */
  reveal(seat: number, hand: Hand, opened: OpenedHand) {
    const choices = recoverChoices(this.keys.table, hand, seat, opened.salt);
    if (!choices) return Promise.reject(new GameError("WrongCards", null));
    return this.run(this.instructions.reveal(seat, this.by, opened.cards, opened.salt, choices), async () => {
      const h = (await this.snapshot()).hand;
      return h.handNumber > hand.handNumber || has(h.revealed, seat);
    });
  }
  /** Copies the last result into the player's private history. */
  recordResult(hand: Hand) {
    const { handNumber } = hand.lastResult;
    return this.run(this.instructions.recordResult(this.by, this.wallet), async () => (await this.ledger()).history.some((r) => r.handNumber === handNumber && r.table.equals(this.keys.table)));
  }
}

/** A flop or turn action carries a commitment made with the salt that is sealed with the
 *  cards. Without it the seat could never reveal. A folded seat never reveals anyway. */
export const needsCards = (hand: Hand, action: ActionKind) => action !== "fold" && (hand.street === 1 || hand.street === 2);

/** Something about the turn changed after `a`. */
export function moved(a: Hand, b: Hand): boolean {
  return b.handNumber !== a.handNumber || b.state !== a.state || b.street !== a.street || b.actor !== a.actor || b.betsThisRound !== a.betsThisRound || b.acted !== a.acted;
}

export async function readTable(per: Per, keys: TableKeys): Promise<TableSnapshot> {
  const [t, h] = await per.accounts([keys.table, keys.hand]);
  if (!t?.data.length || !h?.data.length) throw new GameError("WrongAccount", null);
  return { table: decode("Table", t.data), hand: decode("Hand", h.data), slot: h.slot };
}

/** Every open table. Skips accounts of an older layout: a program upgrade may leave retired ones behind. */
export async function openTables(per: Per): Promise<Table[]> {
  return (await per.programAccounts(PROGRAM_ID, discriminator("Table"))).flatMap(({ key, data }) => {
    try {
      const t = decode("Table", data);
      return !t.closed && new TableKeys(t.id).table.equals(key) ? [t] : [];
    } catch {
      return [];
    }
  });
}
