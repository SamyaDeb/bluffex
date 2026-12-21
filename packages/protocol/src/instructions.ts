// Every instruction of the program, built from the IDL: argument layout, account order,
// signer and writable flags, and fixed addresses all come from there.
import * as anchor from "@coral-xyz/anchor";
import { type AccountMeta, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "buffer";
import idl from "../idl/market_holdem.json" with { type: "json" };
import { coder } from "./accounts.ts";
import {
  ataKey, configKey, delegationKeys, DELEGATION_PROGRAM, escrowKey, HAS_SEASON, houseKey, houseVaultKey, identityKey, ledgerKey, MAGIC_CONTEXT, permissionKey, programDataKey, PROGRAM_ID, seasonKey, SESSION_KEYS_PROGRAM,
  sessionTokenKey, SLOT_HASHES, SOL_USD_FEED, sweepKey, TableKeys, ticketKey, VRF_PROGRAM, withdrawalKey,
} from "./addresses.ts";
import type { ActionKind } from "./hand.ts";
import { concat, i64 } from "./util.ts";

type Named = { [name: string]: PublicKey | null | Named };
interface IdlItem { name: string; writable?: boolean; signer?: boolean; optional?: boolean; address?: string; accounts?: IdlItem[] }

function metas(items: IdlItem[], given: Named, path: string): AccountMeta[] {
  const unknown = Object.keys(given).find((k) => !items.some((i) => i.name === k));
  if (unknown) throw new Error(`${path} has no account ${unknown}`);
  return items.flatMap((item): AccountMeta[] => {
    const value = given[item.name];
    if (item.accounts) return metas(item.accounts, (value ?? {}) as Named, `${path}.${item.name}`);
    if (value instanceof PublicKey) return [{ pubkey: value, isSigner: !!item.signer, isWritable: !!item.writable }];
    if (item.address) return [{ pubkey: new PublicKey(item.address), isSigner: false, isWritable: !!item.writable }];
    // Anchor's way to say "none"
    if (item.optional && value === null) return [{ pubkey: PROGRAM_ID, isSigner: false, isWritable: false }];
    throw new Error(`${path} needs the account ${item.name}`);
  });
}
function ix(name: string, args: Record<string, unknown>, accounts: Named): TransactionInstruction {
  const def = idl.instructions.find((i) => i.name === name);
  if (!def) throw new Error(`the IDL has no instruction ${name}`);
  const keys = metas(def.accounts as IdlItem[], accounts, name);
  return new TransactionInstruction({ programId: PROGRAM_ID, keys, data: coder().instruction.encode(name, args) });
}
/** Which instruction this is, by its discriminator; null if it is not one of ours. */
export function instructionName(i: TransactionInstruction): string | null {
  if (!i.programId.equals(PROGRAM_ID)) return null;
  return idl.instructions.find((d) => d.discriminator.every((b, n) => b === i.data[n]))?.name ?? null;
}

const bn = (n: bigint) => new anchor.BN(n.toString());
const system = SystemProgram.programId;

function delegation(payer: PublicKey, target: PublicKey): Named {
  const d = delegationKeys(target);
  return {
    payer, config: configKey, target, buffer_target: d.buffer, delegation_record_target: d.record, delegation_metadata_target: d.metadata,
    owner_program: PROGRAM_ID, delegation_program: DELEGATION_PROGRAM, system_program: system,
  };
}

/** Who signs for a player: the wallet (no token), or the registered session key. */
export interface Authority { key: PublicKey; token: PublicKey | null }
export const asWallet = (wallet: PublicKey): Authority => ({ key: wallet, token: null });
export const asSession = (session: PublicKey, wallet: PublicKey): Authority => ({ key: session, token: sessionTokenKey(session, wallet) });

export const admin = {
  initConfig: (a: { authority: PublicKey; payer: PublicKey; mint: PublicKey; botOperator: PublicKey; validator: PublicKey; oracleQueue: PublicKey }) =>
    ix("init_config", { bot_operator: a.botOperator, validator: a.validator, oracle_queue: a.oracleQueue }, {
      authority: a.authority, payer: a.payer, program: PROGRAM_ID, program_data: programDataKey, config: configKey, mint: a.mint, escrow: escrowKey, house_vault: houseVaultKey, house: houseKey,
    }),
  delegateHouse: (payer: PublicKey) => ix("delegate_house", {}, delegation(payer, houseKey)),
  initSeason: (payer: PublicKey) => ix("init_season", {}, { payer, season: seasonKey }),
  delegateSeason: (payer: PublicKey) => ix("delegate_season", {}, delegation(payer, seasonKey)),
  setPause: (admin: PublicKey, paused: boolean) => ix("set_pause", { paused }, { admin, config: configKey }),
};

export const custody = {
  initLedger: (wallet: PublicKey, payer: PublicKey, session: PublicKey) => ix("init_ledger", { session }, { wallet, payer, ledger: ledgerKey(wallet) }),
  delegateLedger: (wallet: PublicKey, payer: PublicKey) => ix("delegate_ledger", { wallet }, delegation(payer, ledgerKey(wallet))),
  initLedgerPermission: (wallet: PublicKey) => ix("init_ledger_permission", {}, { ledger: ledgerKey(wallet), permission: permissionKey(ledgerKey(wallet)) }),
  deposit: (wallet: PublicKey, payer: PublicKey, mint: PublicKey, amount: bigint, nonce: bigint) =>
    ix("deposit", { amount: bn(amount), nonce: bn(nonce) }, { wallet, payer, config: configKey, mint, from: ataKey(wallet, mint), escrow: escrowKey, ticket: ticketKey(wallet, nonce) }),
  delegateTicket: (wallet: PublicKey, payer: PublicKey, nonce: bigint) => ix("delegate_ticket", { wallet, nonce: bn(nonce) }, delegation(payer, ticketKey(wallet, nonce))),
  creditDeposit: (wallet: PublicKey, nonce: bigint) =>
    ix("credit_deposit", {}, { ticket: ticketKey(wallet, nonce), ledger: ledgerKey(wallet), permission: permissionKey(ledgerKey(wallet)) }),
  initWithdrawal: (wallet: PublicKey, payer: PublicKey, nonce: bigint) => ix("init_withdrawal", { nonce: bn(nonce) }, { wallet, payer, request: withdrawalKey(wallet, nonce) }),
  delegateWithdrawal: (wallet: PublicKey, payer: PublicKey, nonce: bigint) => ix("delegate_withdrawal", { wallet, nonce: bn(nonce) }, delegation(payer, withdrawalKey(wallet, nonce))),
  requestWithdrawal: (wallet: PublicKey, nonce: bigint, amount: bigint) =>
    ix("request_withdrawal", { amount: bn(amount) }, { wallet, ledger: ledgerKey(wallet), request: withdrawalKey(wallet, nonce), magic_context: MAGIC_CONTEXT }),
  payWithdrawal: (wallet: PublicKey, mint: PublicKey, nonce: bigint) =>
    ix("pay_withdrawal", {}, { config: configKey, request: withdrawalKey(wallet, nonce), wallet, mint, escrow: escrowKey, to: ataKey(wallet, mint) }),
  initSweep: (payer: PublicKey, nonce: bigint) => ix("init_sweep", { nonce: bn(nonce) }, { payer, sweep: sweepKey(nonce) }),
  delegateSweep: (payer: PublicKey, nonce: bigint) => ix("delegate_sweep", { nonce: bn(nonce) }, delegation(payer, sweepKey(nonce))),
  sweepRake: (payer: PublicKey, nonce: bigint) => ix("sweep_rake", {}, { payer, house: houseKey, sweep: sweepKey(nonce), magic_context: MAGIC_CONTEXT }),
  paySweep: (nonce: bigint) => ix("pay_sweep", {}, { sweep: sweepKey(nonce), escrow: escrowKey, house_vault: houseVaultKey }),
  /** `at` is the table and seat the wallet sits at, or null. */
  setSessionViewer: (wallet: PublicKey, session: PublicKey, at: { keys: TableKeys; seat: number } | null) => {
    const cards = at ? at.keys.cards[at.seat] : null;
    return ix("set_session_viewer", { session }, {
      wallet, ledger: ledgerKey(wallet), ledger_permission: permissionKey(ledgerKey(wallet)), table: at && at.keys.table, cards, cards_permission: cards && permissionKey(cards),
    });
  },
};

const VARIANT: Record<ActionKind, string> = { fold: "Fold", check: "Check", call: "Call", bet: "Bet", raise: "Raise" };

/** The instructions of one table. */
export class TableInstructions {
  constructor(readonly keys: TableKeys, readonly oracleQueue: PublicKey) {}

  private seatChange(seat: number, by: Authority, wallet: PublicKey): Named {
    const cards = this.keys.cards[seat];
    return { signer: by.key, table: this.keys.table, hand: this.keys.hand, ledger: ledgerKey(wallet), cards, cards_permission: permissionKey(cards), session_token: by.token };
  }
  private advanceAccounts(): Named {
    const { table, hand, cards, entropy } = this.keys;
    return {
      config: configKey, table, hand, house: houseKey, ...(HAS_SEASON ? { season: seasonKey } : {}), cards0: cards[0], cards1: cards[1], cards2: cards[2], cards3: cards[3], entropy0: entropy[0], entropy1: entropy[1], entropy2: entropy[2], entropy3: entropy[3],
      feed: SOL_USD_FEED, program_identity: identityKey, oracle_queue: this.oracleQueue, vrf_program: VRF_PROGRAM, slot_hashes: SLOT_HASHES,
    };
  }
  private withCrank(signer: PublicKey, seed: Uint8Array, old: PublicKey | null): Named {
    return { signer, advance: this.advanceAccounts(), old_crank: old, crank: this.keys.crank(seed) };
  }

  create(host: PublicKey, payer: PublicKey, botsAllowed: boolean) {
    return ix("create_table", { id: bn(this.keys.id), bots_allowed: botsAllowed }, { host, payer, config: configKey, table: this.keys.table, hand: this.keys.hand });
  }
  createSeat(payer: PublicKey, seat: number) {
    return ix("create_seat", { _id: bn(this.keys.id), seat }, { payer, table: this.keys.table, cards: this.keys.cards[seat], entropy: this.keys.entropy[seat] });
  }
  /** The ten accounts to delegate, with one instruction each. */
  delegateAll(payer: PublicKey): { target: PublicKey; instruction: TransactionInstruction }[] {
    const one = (kind: string, seat: number, target: PublicKey) => ({ target, instruction: ix("delegate_table_account", { id: bn(this.keys.id), kind: { [kind]: {} }, seat }, delegation(payer, target)) });
    const { table, hand, cards, entropy } = this.keys;
    return [one("Table", 0, table), one("Hand", 0, hand), ...cards.map((c, s) => one("HoleCards", s, c)), ...entropy.map((e, s) => one("Entropy", s, e))];
  }
  initPermissions(seat: number) {
    const cards = this.keys.cards[seat], entropy = this.keys.entropy[seat];
    return ix("init_table_permissions", { seat }, { table: this.keys.table, cards, cards_permission: permissionKey(cards), entropy, entropy_permission: permissionKey(entropy) });
  }
  sit(seat: number, by: Authority, wallet: PublicKey, sealKey: Uint8Array) {
    return ix("sit", { seat, seal_key: [...sealKey] }, this.seatChange(seat, by, wallet));
  }
  sitBot(seat: number, by: Authority, wallet: PublicKey, sealKey: Uint8Array, botOperator: PublicKey) {
    return ix("sit_bot", { seat, seal_key: [...sealKey] }, { sit: this.seatChange(seat, by, wallet), bot_operator: botOperator, config: configKey });
  }
  leave(seat: number, by: Authority, wallet: PublicKey) {
    return ix("leave", { seat }, this.seatChange(seat, by, wallet));
  }
  evict(seat: number, anyone: PublicKey, wallet: PublicKey) {
    return ix("evict", { seat }, this.seatChange(seat, asWallet(anyone), wallet));
  }
  sitIn(seat: number, by: Authority) {
    return ix("sit_in", { seat }, { signer: by.key, table: this.keys.table, session_token: by.token });
  }
  topUp(seat: number, by: Authority, wallet: PublicKey) {
    return ix("top_up", { seat }, { signer: by.key, table: this.keys.table, hand: this.keys.hand, ledger: ledgerKey(wallet), session_token: by.token });
  }
  submitEntropy(seat: number, by: Authority, bytes: Uint8Array) {
    return ix("submit_entropy", { bytes: [...bytes] }, { signer: by.key, table: this.keys.table, hand: this.keys.hand, entropy: this.keys.entropy[seat], session_token: by.token });
  }
  /** `lockCommit` goes with every action (doc 03, "Cash Out"): `lockCommitFor` makes it. */
  act(by: Authority, action: ActionKind, lockCommit: Uint8Array) {
    if (lockCommit.length !== 32) throw new Error("a lock commitment is 32 bytes");
    return ix("act", { action: { [VARIANT[action]]: {} }, lock_commit: [...lockCommit] }, { signer: by.key, table: this.keys.table, hand: this.keys.hand, session_token: by.token });
  }
  /** `choices` opens the seat's flop and turn Cash Out commitments: 0 hold, 1 lock. */
  reveal(seat: number, by: Authority, cards: readonly number[], salt: Uint8Array, choices: readonly [number, number]) {
    return ix("reveal", { seat, cards: [...cards], salt: [...salt], choices: [...choices] }, { signer: by.key, table: this.keys.table, hand: this.keys.hand, session_token: by.token });
  }
  recordResult(by: Authority, wallet: PublicKey) {
    return ix("record_result", {}, { signer: by.key, ledger: ledgerKey(wallet), hand: this.keys.hand, session_token: by.token });
  }
  advance() {
    return ix("advance", {}, this.advanceAccounts());
  }
  ensureCrank(anyone: PublicKey, seed: Uint8Array, old: PublicKey | null) {
    return ix("ensure_crank", { seed: [...seed] }, this.withCrank(anyone, seed, old));
  }
  schedule(host: PublicKey, seed: Uint8Array, old: PublicKey | null) {
    return ix("schedule", { seed: [...seed] }, this.withCrank(host, seed, old));
  }
  cancelCrank(host: PublicKey, crank: PublicKey) {
    return ix("cancel_crank", {}, { signer: host, config: configKey, table: this.keys.table, hand: this.keys.hand, crank });
  }
  close(host: PublicKey, crank: PublicKey | null) {
    return ix("close_table", {}, { signer: host, config: configKey, table: this.keys.table, crank });
  }
}

// ---------- session-keys program (SessionTokenV2 only) ----------

export const MAX_SESSION_SECONDS = 7 * 24 * 3600;
const CREATE_SESSION_V2 = Uint8Array.of(0xdf, 0xe9, 0x6c, 0x07, 0x41, 0xc2, 0xeb, 0x26);
const REVOKE_SESSION_V2 = Uint8Array.of(0xd3, 0x3b, 0x7d, 0xbc, 0x2b, 0x9b, 0x08, 0x66);

export const session = {
  /** Sends no SOL to the session key. The token lasts until `validUntil`, at most 7 days. */
  create: (wallet: PublicKey, key: PublicKey, payer: PublicKey, validUntil: number) =>
    new TransactionInstruction({
      programId: SESSION_KEYS_PROGRAM,
      data: Buffer.from(concat(CREATE_SESSION_V2, Uint8Array.of(1, 0, 1), i64(BigInt(validUntil)), Uint8Array.of(0))),
      keys: [
        { pubkey: sessionTokenKey(key, wallet), isSigner: false, isWritable: true }, { pubkey: key, isSigner: true, isWritable: true }, { pubkey: payer, isSigner: true, isWritable: true },
        { pubkey: wallet, isSigner: true, isWritable: false }, { pubkey: PROGRAM_ID, isSigner: false, isWritable: false }, { pubkey: system, isSigner: false, isWritable: false },
      ],
    }),
  /** Rent goes back to `payer`, who paid for the token. The wallet signs, unless the token has expired. */
  revoke: (wallet: PublicKey, key: PublicKey, payer: PublicKey, expired: boolean) =>
    new TransactionInstruction({
      programId: SESSION_KEYS_PROGRAM, data: Buffer.from(REVOKE_SESSION_V2),
      keys: [
        { pubkey: sessionTokenKey(key, wallet), isSigner: false, isWritable: true }, { pubkey: payer, isSigner: false, isWritable: true }, { pubkey: wallet, isSigner: !expired, isWritable: false },
        { pubkey: system, isSigner: false, isWritable: false },
      ],
    }),
};
