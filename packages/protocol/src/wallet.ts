// What the wallet itself does: open an account, deposit, change the session key, withdraw.
// On base somebody else pays, because players hold no SOL (G16, G27).
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { decode } from "./accounts.ts";
import { ataKey, ledgerKey, PERMISSION_PROGRAM, permissionKey, PROGRAM_ID, sessionTokenKey, TableKeys, ticketKey, withdrawalKey } from "./addresses.ts";
import { isGameError, NotSeenError, RpcError } from "./errors.ts";
import { custody, session, TableInstructions } from "./instructions.ts";
import { act } from "./player.ts";
import type { Base, Per, TxSigner } from "./rpc.ts";
import { equalBytes, fromBase64, isNobody, waitFor } from "./util.ts";

/** G25: the wallet's private account cannot be made private. Its funds are safe; use a new wallet. */
export class BlockedError extends Error {
  constructor() {
    super("this wallet's private account is blocked; use a new wallet");
    this.name = "BlockedError";
  }
}

/** The base transactions a sponsor pays for (doc 07, "Relayer service"). */
export type SponsorRequest =
  | { kind: "ledger"; wallet: PublicKey; session: PublicKey }
  | { kind: "session"; wallet: PublicKey; session: PublicKey; validUntil: number }
  | { kind: "deposit"; wallet: PublicKey; amount: bigint; nonce: bigint }
  | { kind: "withdrawal"; wallet: PublicKey; nonce: bigint }
  /** A table hosted by `wallet` (G28). The sponsor delegates its ten accounts afterwards. */
  | { kind: "table"; wallet: PublicKey; id: bigint; botsAllowed: boolean };

/** Both sides build from this: the sponsor to create, the player to check. */
export function sponsoredInstructions(r: SponsorRequest, payer: PublicKey, mint: PublicKey): TransactionInstruction[] {
  switch (r.kind) {
    case "ledger": return [custody.initLedger(r.wallet, payer, r.session), custody.delegateLedger(r.wallet, payer)];
    case "session": return [session.create(r.wallet, r.session, payer, r.validUntil)];
    case "deposit": return [custody.deposit(r.wallet, payer, mint, r.amount, r.nonce), custody.delegateTicket(r.wallet, payer, r.nonce)];
    case "withdrawal": return [custody.initWithdrawal(r.wallet, payer, r.nonce), custody.delegateWithdrawal(r.wallet, payer, r.nonce)];
    case "table": {
      const ix = new TableInstructions(new TableKeys(r.id), PublicKey.default); // the VRF queue is not used here
      return [ix.create(r.wallet, payer, r.botsAllowed), ...[0, 1, 2, 3].map((seat) => ix.createSeat(payer, seat))];
    }
  }
}
/** A wallet must not sign what a server sends without looking: the transaction has to be
 *  exactly the expected instructions, paid by somebody else. */
export function checkSponsored(tx: Transaction, r: SponsorRequest, mint: PublicKey): void {
  const payer = tx.feePayer;
  if (!payer || payer.equals(r.wallet)) throw new Error("the sponsor must pay");
  const expected = sponsoredInstructions(r, payer, mint);
  const same = tx.instructions.length === expected.length && tx.instructions.every((i, n) => {
    const e = expected[n];
    // The message merges flags per account, so only addresses, order and data compare.
    return i.programId.equals(e.programId) && equalBytes(i.data, e.data) && i.keys.length === e.keys.length && i.keys.every((k, m) => k.pubkey.equals(e.keys[m].pubkey));
  });
  if (!same) throw new Error("the sponsor sent a different transaction");
}

/** Asks the relayer's HTTP services. */
export class RelayerClient {
  constructor(readonly faucetUrl: string, readonly sponsorUrl: string) {}
  private async post(url: string, body: object): Promise<any> {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) throw new RpcError(j.error ?? `HTTP ${r.status}`, r.status);
    return j;
  }
  /** Test USDC. Resolves after the transfer is confirmed. */
  async faucet(wallet: PublicKey): Promise<{ signature: string; amount: bigint }> {
    const r = await this.post(`${this.faucetUrl}/faucet`, { wallet: wallet.toBase58() });
    return { signature: r.signature, amount: BigInt(r.amount) };
  }
  async sponsored(r: SponsorRequest): Promise<Transaction> {
    const body = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : typeof v === "object" ? v.toBase58() : v]));
    return Transaction.from(fromBase64((await this.post(`${this.sponsorUrl}/sponsor`, body)).transaction) as never);
  }
  async payWithdrawal(wallet: PublicKey, nonce: bigint): Promise<string> {
    return (await this.post(`${this.sponsorUrl}/pay-withdrawal`, { wallet: wallet.toBase58(), nonce: nonce.toString() })).signature;
  }
  /** The sponsor sends the ten delegations of a table it paid for itself (G28). */
  async delegateTable(wallet: PublicKey, id: bigint): Promise<string[]> {
    return (await this.post(`${this.sponsorUrl}/delegate-table`, { wallet: wallet.toBase58(), id: id.toString() })).signatures;
  }
}

/** `per` is connected as the wallet itself. */
export class WalletFlows {
  constructor(readonly per: Per, readonly base: Base, readonly relayer: RelayerClient, readonly mint: PublicKey) {}
  private get signer() {
    return this.per.signer!;
  }
  get wallet() {
    return this.signer.publicKey;
  }

  private async sponsored(r: SponsorRequest, also: TxSigner[] = []): Promise<string> {
    let tx = await this.relayer.sponsored(r);
    checkSponsored(tx, r, this.mint);
    for (const s of [this.signer, ...also]) tx = await s.signTransaction(tx);
    return this.base.submit(tx);
  }

  /** The ledger, and then its permission. Must come before any deposit (G25). Safe to repeat. */
  async openLedger(sessionKey: PublicKey): Promise<void> {
    const ledger = ledgerKey(this.wallet);
    if (!(await this.base.owner(ledger))) {
      // Checked before anybody pays for a ledger that could never become private.
      if (await this.permissionBlocked()) throw new BlockedError();
      await this.sponsored({ kind: "ledger", wallet: this.wallet, session: sessionKey });
    }
    if (!(await waitFor(async () => (await this.per.account(ledger)) !== null, 30_000))) {
      // A blocked ledger does not show up on the PER at all (measured on devnet).
      if (await this.permissionBlocked()) throw new BlockedError();
      throw new Error("the ledger did not reach the PER");
    }
    if (await this.ledgerIsPrivate()) return;
    await act(this.per, [custody.initLedgerPermission(this.wallet)], [this.signer], () => this.ledgerIsPrivate()).catch(async (e) => {
      if (await this.ledgerIsPrivate()) return;
      // Somebody sent lamports to the address first. No funds are lost: use a new wallet.
      throw isGameError(e) ? new BlockedError() : e;
    });
  }
  /** G25: somebody sent lamports to the ledger's permission address on base before the
   *  permission existed. Such an address can never hold the permission. */
  async permissionBlocked(): Promise<boolean> {
    const a = await this.base.account(permissionKey(ledgerKey(this.wallet)));
    return !!a && a.lamports > 0n && a.data.length === 0 && !(await this.ledgerIsPrivate());
  }
  async ledgerIsPrivate(): Promise<boolean> {
    const p = await this.per.account(permissionKey(ledgerKey(this.wallet)));
    return !!p && p.owner.equals(PERMISSION_PROGRAM) && p.data.length > 0;
  }

  /** A session token on base, and then the key on the ledger (and seat, if seated). Both
   *  steps can be done apart: the first takes seconds, the second a moment. */
  async createSession(key: TxSigner, validUntil: number): Promise<void> {
    const token = sessionTokenKey(key.publicKey, this.wallet);
    if (!(await this.base.account(token))) await this.sponsored({ kind: "session", wallet: this.wallet, session: key.publicKey, validUntil }, [key]);
    if (!(await waitFor(() => this.per.account(token), 30_000, 100))) throw new Error("the session token did not reach the PER");
  }
  async useSession(key: PublicKey, tableId: bigint | null): Promise<void> {
    const ledger = (await this.per.read("PlayerLedger", ledgerKey(this.wallet)))!;
    if (ledger.session.equals(key)) return;
    const seated = !isNobody(ledger.table);
    const keys = tableId === null ? null : new TableKeys(tableId);
    if (seated && !keys?.table.equals(ledger.table)) throw new Error("the wallet sits at another table");
    await act(this.per, [custody.setSessionViewer(this.wallet, key, seated ? { keys: keys!, seat: ledger.seat } : null)], [this.signer], async () =>
      (await this.per.read("PlayerLedger", ledgerKey(this.wallet)))!.session.equals(key));
  }

  /** Logout (F1): the ledger, and the seat's cards if seated, stop naming any session key.
   *  Closing or expiring the token on base does not do this; only the wallet can. Afterwards
   *  the old key reads nothing, with its old login or a new one. Safe to repeat. */
  async clearSession(tableId: bigint | null): Promise<void> {
    const read = async () => (await this.per.read("PlayerLedger", ledgerKey(this.wallet)))!;
    const ledger = await read();
    if (ledger.session.equals(PublicKey.default)) return;
    const seated = !isNobody(ledger.table), keys = tableId === null ? null : new TableKeys(tableId);
    if (seated && !keys?.table.equals(ledger.table)) throw new Error("the wallet sits at a table: name it, or leave first");
    await act(this.per, [custody.setSessionViewer(this.wallet, PublicKey.default, seated ? { keys: keys!, seat: ledger.seat } : null)], [this.signer], async () =>
      (await read()).session.equals(PublicKey.default));
  }

  /** Refuses to move tokens before the ledger is private. */
  async deposit(amount: bigint, nonce: bigint): Promise<void> {
    if (!(await this.ledgerIsPrivate())) throw new Error("open the ledger first");
    await this.sponsored({ kind: "deposit", wallet: this.wallet, amount, nonce });
    const ticket = ticketKey(this.wallet, nonce);
    if (!(await waitFor(() => this.per.account(ticket), 30_000))) throw new Error("the deposit ticket did not reach the PER");
    await this.credit(nonce);
  }
  /** Safe to repeat, for a deposit that was interrupted. */
  async credit(nonce: bigint): Promise<void> {
    const consumed = async () => (await this.per.read("DepositTicket", ticketKey(this.wallet, nonce)))?.consumed === true;
    if (!(await consumed())) await act(this.per, [custody.creditDeposit(this.wallet, nonce)], [this.signer], consumed);
  }

  /** The request is created only now and filled at once (G26): while an empty one is open,
   *  anyone can search the balance. */
  async withdraw(amount: bigint, nonce: bigint): Promise<string> {
    const request = withdrawalKey(this.wallet, nonce);
    const { available } = (await this.per.read("PlayerLedger", ledgerKey(this.wallet)))!;
    if (amount <= 0n || amount > available) throw new Error("not enough balance"); // before anything is opened
    await this.sponsored({ kind: "withdrawal", wallet: this.wallet, nonce });
    if (!(await waitFor(() => this.per.account(request), 30_000, 100))) throw new Error("the request did not reach the PER");
    await this.per.send([custody.requestWithdrawal(this.wallet, nonce, amount)]).catch((e) => {
      if (!(e instanceof NotSeenError)) throw e;
    });
    const back = await waitFor(async () => {
      const a = await this.base.account(request);
      return a?.owner.equals(PROGRAM_ID) && decode("WithdrawalRequest", a.data).amount === amount;
    }, 60_000, 700);
    if (!back) throw new Error("the request did not come back to base");
    return this.relayer.payWithdrawal(this.wallet, nonce);
  }
  /** A new table hosted by this wallet (G28): created and delegated on base, paid by the
   *  sponsor, then made private on the PER. Safe to repeat. Throws `TableBlockedError` if a
   *  stranger blocked one of its permission addresses (G25): use a new id. */
  async createTable(id: bigint, botsAllowed = true, step: (name: string) => void = () => {}): Promise<void> {
    const keys = new TableKeys(id), ix = new TableInstructions(keys, PublicKey.default);
    if (!(await this.base.account(keys.table))) {
      await this.sponsored({ kind: "table", wallet: this.wallet, id, botsAllowed });
      step("created");
    }
    await this.relayer.delegateTable(this.wallet, id);
    step("delegated");
    const all = [keys.table, keys.hand, ...keys.cards, ...keys.entropy];
    if (!(await waitFor(async () => (await this.per.accounts(all)).every((a) => a !== null), 30_000))) throw new Error("the table did not reach the PER");
    const permissions = async () => (await this.per.read("Table", keys.table))?.permissions ?? 0;
    if ((await permissions()) !== 0xff) {
      const ready = async () => (await permissions()) === 0xff;
      await act(this.per, [0, 1, 2, 3].map((seat) => ix.initPermissions(seat)), [this.signer], ready).catch(async (e) => {
        if (await ready()) return;
        throw isGameError(e) ? new TableBlockedError(id) : e;
      });
    }
    step("private");
  }

  tokens = async () => {
    const key = ataKey(this.wallet, this.mint);
    return (await this.base.account(key)) ? this.base.tokens(key) : 0n;
  };
}

/** A permission address of this table was taken before it existed (G25). */
export class TableBlockedError extends Error {
  override name = "TableBlockedError";
  constructor(readonly id: bigint) {
    super("this table id is blocked; use a new one");
  }
}
