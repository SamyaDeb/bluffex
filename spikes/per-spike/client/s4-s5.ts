// Devnet + devnet-tee run of spikes S5 (Hydra crank, no relayer) and S4 (custody).
// Writes sanitized evidence (no dates) to evidence/devnet/spikes-s4-s5.json.

import * as anchor from "@coral-xyz/anchor";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createMint, getOrCreateAssociatedTokenAccount, mintTo, getAccount, TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import {
  getAuthToken, delegationRecordPdaFromDelegatedAccount, delegationMetadataPdaFromDelegatedAccount,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  MAGIC_PROGRAM_ID, MAGIC_CONTEXT_ID, EPHEMERAL_VAULT_ID, DELEGATION_PROGRAM_ID,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BASE_URL = "https://api.devnet.solana.com";
const TEE_URL = "https://devnet-tee.magicblock.app";
const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
const HYDRA_EPHEMERAL = new PublicKey("eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf");
const USDC = 1_000_000n; // 6 decimals
const ONLY = process.env.ONLY ?? "all"; // all | s5 | s4

const here = path.dirname(new URL(import.meta.url).pathname);
const idl = JSON.parse(fs.readFileSync(path.join(here, "../target/idl/per_spike.json"), "utf8"));
const PROGRAM_ID = new PublicKey(idl.address);
const keyDir = path.join(os.homedir(), ".config/solana/market-holdem/spike");
const load = (n: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keyDir, n + ".json"), "utf8"))));
const owner = load("owner"), session = load("session");
const statePath = path.join(keyDir, "spike-state.json"); // test mint address (public), kept outside the repo
const state: Record<string, string> = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {};

const R: Record<string, any> = {};
const evidence: Record<string, any> = { program_id: PROGRAM_ID.toBase58(), cluster: "devnet", per: TEE_URL, results: R };
const ms = () => Number(process.hrtime.bigint() / 1_000_000n);
const sleep = (t: number) => new Promise((r) => setTimeout(r, t));
const log = (...a: any[]) => console.log("[spike]", ...a);

const base = new Connection(BASE_URL, "confirmed");
const coder = new anchor.BorshCoder(idl);
const program = new anchor.Program(idl, new anchor.AnchorProvider(base, new anchor.Wallet(owner), {}));
const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
const u64le = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const validatorMeta = [{ pubkey: TEE_VALIDATOR, isSigner: false, isWritable: false }];
const delegationAccts = (acc: PublicKey) => ({
  buffer: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(acc, PROGRAM_ID),
  record: delegationRecordPdaFromDelegatedAccount(acc),
  metadata: delegationMetadataPdaFromDelegatedAccount(acc),
});

async function teeConn(kp: Keypair): Promise<Connection> {
  const { token } = await getAuthToken(TEE_URL, kp.publicKey, async (m) => nacl.sign.detached(m, kp.secretKey));
  return new Connection(`${TEE_URL}?token=${token}`, { commitment: "confirmed", wsEndpoint: `wss://devnet-tee.magicblock.app?token=${token}` });
}
async function send(conn: Connection, ixs: TransactionInstruction[], signers: Keypair[], skipPreflight = true) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = signers[0].publicKey;
  const t0 = ms();
  const sig = await sendAndConfirmTransaction(conn, tx, signers, { skipPreflight, commitment: "confirmed" });
  return { sig, ms: ms() - t0 };
}
async function waitFor<T>(f: () => Promise<T | null | undefined | false>, timeoutMs: number, every = 200): Promise<T | null> {
  const end = ms() + timeoutMs;
  while (ms() < end) { try { const v = await f(); if (v) return v as T; } catch {} await sleep(every); }
  return null;
}
const errMsg = (e: any) => String(e?.message ?? e).slice(0, 300);

async function s5(tee: Connection) {
  const ticker = pda([Buffer.from("ticker"), owner.publicKey.toBuffer()]);
  if (!(await base.getAccountInfo(ticker))) {
    const ix = await program.methods.initTicker().accounts({ authority: owner.publicKey } as any).instruction();
    R.s5_init_ticker = (await send(base, [ix], [owner], false)).sig;
  }
  if (!(await base.getAccountInfo(ticker))!.owner.equals(DELEGATION_PROGRAM_ID)) {
    const d = delegationAccts(ticker);
    const ix = await program.methods.delegateTicker().accountsPartial({
      authority: owner.publicKey, ticker, bufferTicker: d.buffer, delegationRecordTicker: d.record, delegationMetadataTicker: d.metadata,
    }).remainingAccounts(validatorMeta).instruction();
    R.s5_delegate_ticker = (await send(base, [ix], [owner], false)).sig;
  }
  await waitFor(() => tee.getAccountInfo(ticker), 30_000, 500);
  const read = async () => coder.accounts.decode("Ticker", (await tee.getAccountInfo(ticker))!.data);

  // Measure PER slot time to pick the interval.
  const s0 = await tee.getSlot(); const t0 = ms(); await sleep(3000);
  const slotMs = (ms() - t0) / Math.max(1, (await tee.getSlot()) - s0);
  const intervalSlots = Math.max(1, Math.round(500 / slotMs)); // about every 0.5 s
  const runSecs = 30;
  const iterations = Math.ceil((runSecs * 1000) / (intervalSlots * slotMs)) + 4;
  R.s5_per_slot_ms = Math.round(slotMs * 100) / 100;

  const before = await read();
  const seed = Buffer.from(nacl.randomBytes(32));
  const crank = PublicKey.findProgramAddressSync([Buffer.from("crank"), ticker.toBuffer(), seed], HYDRA_EPHEMERAL)[0];
  try {
    const ix = await program.methods.scheduleTicker([...seed], new anchor.BN(intervalSlots), new anchor.BN(iterations)).accountsPartial({
      payer: owner.publicKey, ticker, crank, vault: EPHEMERAL_VAULT_ID, magicProgram: MAGIC_PROGRAM_ID, hydraProgram: HYDRA_EPHEMERAL,
    }).instruction();
    R.s5_schedule = await send(tee, [ix], [owner], false);
  } catch (e) { R.s5_schedule = { error: errMsg(e) }; return; }
  log(`S5 crank scheduled: every ${intervalSlots} slots x ${iterations}; watching ${runSecs + 5}s with no relayer`);
  await sleep((runSecs + 5) * 1000);
  const after = await read();
  const steps = after.steps - before.steps, crankSteps = after.crank_steps - before.crank_steps, calls = after.calls - before.calls;
  R.s5_crank = {
    interval_slots: intervalSlots, iterations, watched_secs: runSecs + 5, step_secs: 2,
    crank_calls: calls, steps, steps_driven_by_own_crank: crankSteps,
    expected_steps_about: Math.floor((runSecs + 5) / 2) - 1,
    max_late_secs_after_deadline: after.max_late_secs,
    pass: steps >= Math.floor((runSecs + 5) / 2) - 3 && crankSteps === steps && after.max_late_secs <= 1,
  };
}

async function s4(tee: Connection, teeSession: Connection) {
  // Test mint (owner is mint authority; devnet test token only).
  let mint: PublicKey;
  if (state.test_mint) mint = new PublicKey(state.test_mint);
  else {
    mint = await createMint(base, owner, owner.publicKey, null, 6);
    state.test_mint = mint.toBase58();
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
  }
  R.s4_test_mint = mint.toBase58();
  const ata = await getOrCreateAssociatedTokenAccount(base, owner, mint, owner.publicKey);
  if ((await getAccount(base, ata.address)).amount < 100n * USDC) await mintTo(base, owner, mint, ata.address, owner, 100n * USDC);

  const escrowAuth = pda([Buffer.from("escrow_auth")]);
  const escrow = pda([Buffer.from("escrow"), mint.toBuffer()]);
  if (!(await base.getAccountInfo(escrow))) {
    const ix = await program.methods.initEscrow().accountsPartial({ payer: owner.publicKey, mint, escrowAuth, escrow, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).instruction();
    R.s4_init_escrow = (await send(base, [ix], [owner], false)).sig;
  }
  const ledger = pda([Buffer.from("ledger"), owner.publicKey.toBuffer()]);
  if (!(await base.getAccountInfo(ledger))) {
    const ix = await program.methods.initLedger().accounts({ wallet: owner.publicKey } as any).instruction();
    R.s4_init_ledger = (await send(base, [ix], [owner], false)).sig;
  }
  if (!(await base.getAccountInfo(ledger))!.owner.equals(DELEGATION_PROGRAM_ID)) {
    const d = delegationAccts(ledger);
    const ix = await program.methods.delegateLedger().accountsPartial({ wallet: owner.publicKey, ledger, bufferLedger: d.buffer, delegationRecordLedger: d.record, delegationMetadataLedger: d.metadata }).remainingAccounts(validatorMeta).instruction();
    R.s4_delegate_ledger = (await send(base, [ix], [owner], false)).sig;
  }
  await waitFor(() => tee.getAccountInfo(ledger), 30_000, 500);
  const readLedger = async () => BigInt(coder.accounts.decode("Ledger", (await tee.getAccountInfo(ledger))!.data).available.toString());
  const tokenBal = async (a: PublicKey) => (await getAccount(base, a)).amount;

  const wallet0 = await tokenBal(ata.address), escrow0 = await tokenBal(escrow), ledger0 = await readLedger();
  const DEP = 30n * USDC, WD = 12n * USDC;

  // Deposit: tokens -> escrow, ticket created and delegated in one base tx.
  const dNonce = BigInt("0x" + Buffer.from(nacl.randomBytes(8)).toString("hex"));
  const ticket = pda([Buffer.from("deposit"), owner.publicKey.toBuffer(), u64le(dNonce)]);
  {
    const dep = await program.methods.deposit(new anchor.BN(DEP.toString()), new anchor.BN(dNonce.toString())).accountsPartial({
      wallet: owner.publicKey, mint, walletAta: ata.address, escrow, ticket, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    }).instruction();
    const d = delegationAccts(ticket);
    const del = await program.methods.delegateTicket(new anchor.BN(dNonce.toString())).accountsPartial({ wallet: owner.publicKey, ticket, bufferTicket: d.buffer, delegationRecordTicket: d.record, delegationMetadataTicket: d.metadata }).remainingAccounts(validatorMeta).instruction();
    R.s4_deposit = await send(base, [dep, del], [owner], false);
  }
  const tSeen = ms();
  await waitFor(() => tee.getAccountInfo(ticket), 30_000, 200);
  R.s4_ticket_visible_on_per_ms = ms() - tSeen;
  {
    const ix = await program.methods.creditDeposit().accountsPartial({ signer: owner.publicKey, ticket, ledger }).instruction();
    R.s4_credit = await send(tee, [ix], [owner], false);
    R.s4_credit_again = await send(tee, [ix], [owner], false); // must be a no-op
  }
  const ledger1 = await readLedger();
  R.s4_ledger_credited_once = ledger1 - ledger0 === DEP;

  // Withdrawal request: created and delegated on base, filled on the PER, committed back.
  const wNonce = BigInt("0x" + Buffer.from(nacl.randomBytes(8)).toString("hex"));
  const request = pda([Buffer.from("withdraw"), owner.publicKey.toBuffer(), u64le(wNonce)]);
  {
    const init = await program.methods.initWithdrawal(new anchor.BN(wNonce.toString())).accountsPartial({ wallet: owner.publicKey, request, systemProgram: SystemProgram.programId }).instruction();
    const d = delegationAccts(request);
    const del = await program.methods.delegateWithdrawal(new anchor.BN(wNonce.toString())).accountsPartial({ wallet: owner.publicKey, request, bufferRequest: d.buffer, delegationRecordRequest: d.record, delegationMetadataRequest: d.metadata }).remainingAccounts(validatorMeta).instruction();
    R.s4_init_withdrawal = await send(base, [init, del], [owner], false);
  }
  await waitFor(() => tee.getAccountInfo(request), 30_000, 200);
  // A session key must not be able to withdraw.
  try {
    const ix = await program.methods.requestWithdrawal(new anchor.BN(WD.toString())).accountsPartial({ wallet: session.publicKey, ledger, request, magicProgram: MAGIC_PROGRAM_ID, magicContext: MAGIC_CONTEXT_ID }).instruction();
    await send(teeSession, [ix], [session], false);
    R.s4_session_key_withdraw = "ACCEPTED (bad)";
  } catch { R.s4_session_key_withdraw = "rejected (good)"; }
  {
    const ix = await program.methods.requestWithdrawal(new anchor.BN(WD.toString())).accountsPartial({ wallet: owner.publicKey, ledger, request, magicProgram: MAGIC_PROGRAM_ID, magicContext: MAGIC_CONTEXT_ID }).instruction();
    try { R.s4_request_withdrawal = await send(tee, [ix], [owner], false); }
    catch (e) { R.s4_request_withdrawal = { error: errMsg(e) }; return; }
  }
  const tCommit = ms();
  const committed = await waitFor(async () => {
    const a = await base.getAccountInfo(request);
    if (!a || !a.owner.equals(PROGRAM_ID)) return null;
    const w = coder.accounts.decode("WithdrawalRequest", a.data);
    return BigInt(w.amount.toString()) === WD ? w : null;
  }, 60_000, 500);
  R.s4_request_on_base_after_ms = committed ? ms() - tCommit : null;
  if (!committed) { R.s4_request_committed = false; return; }
  R.s4_request_committed = true;

  const pay = await program.methods.payWithdrawal().accountsPartial({ payer: owner.publicKey, request, mint, escrowAuth, escrow, walletAta: ata.address, tokenProgram: TOKEN_PROGRAM_ID }).instruction();
  R.s4_pay = await send(base, [pay], [owner], false);
  try { await send(base, [pay], [owner], false); R.s4_pay_again = "ACCEPTED (bad)"; }
  catch { R.s4_pay_again = "rejected (good)"; }

  const wallet1 = await tokenBal(ata.address), escrow1 = await tokenBal(escrow), ledger2 = await readLedger();
  R.s4_reconcile = {
    deposit_usdc: Number(DEP / USDC), withdraw_usdc: Number(WD / USDC),
    wallet_delta: Number(wallet1 - wallet0) / 1e6, escrow_delta: Number(escrow1 - escrow0) / 1e6, ledger_delta: Number(ledger2 - ledger0) / 1e6,
    ok: wallet1 - wallet0 === WD - DEP && escrow1 - escrow0 === DEP - WD && ledger2 - ledger0 === DEP - WD,
    escrow_equals_sum_of_ledgers_for_this_wallet: escrow1 === ledger2,
  };
}

async function main() {
  const ver = await (await fetch(TEE_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getVersion" }) })).json();
  evidence.per_version = ver.result;
  const tee = await teeConn(owner);
  const teeSession = await teeConn(session);
  if (ONLY === "all" || ONLY === "s5") { try { await s5(tee); } catch (e) { R.s5_error = errMsg(e); } }
  if (ONLY === "all" || ONLY === "s4") { try { await s4(tee, teeSession); } catch (e) { R.s4_error = errMsg(e); } }
  const out = path.join(here, "../../../evidence/devnet/spikes-s4-s5.json");
  if (fs.existsSync(out)) {
    const prev = JSON.parse(fs.readFileSync(out, "utf8")).results ?? {};
    for (const k of Object.keys(prev)) if (!(k in R)) R[k] = prev[k];
  }
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2) + "\n");
  log("evidence written", out);
  console.log(JSON.stringify(R, null, 2));
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
