// Devnet + devnet-tee run of spikes S0–S3 against the deployed spike program.
// Writes sanitized evidence (no private payloads, no dates) to evidence/devnet/.
// Never prints card values.

import * as anchor from "@coral-xyz/anchor";
import {
  ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction,
  sendAndConfirmTransaction, SYSVAR_SLOT_HASHES_PUBKEY,
} from "@solana/web3.js";
import {
  getAuthToken, verifyTeeRpcIntegrity, permissionPdaFromAccount,
  delegationRecordPdaFromDelegatedAccount, delegationMetadataPdaFromDelegatedAccount,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  PERMISSION_PROGRAM_ID, MAGIC_PROGRAM_ID, MAGIC_CONTEXT_ID, EPHEMERAL_VAULT_ID, DELEGATION_PROGRAM_ID,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import nacl from "tweetnacl";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BASE_URL = "https://api.devnet.solana.com";
const TEE_URL = "https://devnet-tee.magicblock.app";
const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
const EPHEMERAL_QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
const VRF_PROGRAM_ID = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const SESSION_KEYS_ID = new PublicKey("KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5");
const FEED = new PublicKey("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");
const CAPTURE_RUNS = Number(process.env.CAPTURE_RUNS ?? 100);
const CAPTURE_MODE = process.env.CAPTURE_MODE ?? "single"; // single | burst

const here = path.dirname(new URL(import.meta.url).pathname);
const idl = JSON.parse(fs.readFileSync(path.join(here, "../target/idl/per_spike.json"), "utf8"));
const PROGRAM_ID = new PublicKey(idl.address);
const keyDir = path.join(os.homedir(), ".config/solana/market-holdem/spike");
const load = (n: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keyDir, n + ".json"), "utf8"))));
const owner = load("owner"), session = load("session"), stranger = load("stranger");

const evidence: Record<string, any> = { program_id: PROGRAM_ID.toBase58(), cluster: "devnet", per: TEE_URL, results: {} };
const R = evidence.results;
const ms = () => Number(process.hrtime.bigint() / 1_000_000n);
const sleep = (t: number) => new Promise((r) => setTimeout(r, t));
const log = (...a: any[]) => console.log("[spike]", ...a);

const base = new Connection(BASE_URL, "confirmed");
const coder = new anchor.BorshCoder(idl);
const program = new anchor.Program(idl, new anchor.AnchorProvider(base, new anchor.Wallet(owner), {}));

const seatPda = PublicKey.findProgramAddressSync([Buffer.from("seat"), owner.publicKey.toBuffer()], PROGRAM_ID)[0];
const capturePda = PublicKey.findProgramAddressSync([Buffer.from("capture"), owner.publicKey.toBuffer()], PROGRAM_ID)[0];
const identityPda = PublicKey.findProgramAddressSync([Buffer.from("identity")], PROGRAM_ID)[0];
const sessionToken = PublicKey.findProgramAddressSync(
  [Buffer.from("session_token_v2"), PROGRAM_ID.toBuffer(), session.publicKey.toBuffer(), owner.publicKey.toBuffer()], SESSION_KEYS_ID)[0];

async function teeConn(kp: Keypair | null): Promise<Connection> {
  if (!kp) return new Connection(TEE_URL, "confirmed");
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

const decodeSeat = (d: Buffer) => coder.accounts.decode("Seat", d);

async function tryRead(conn: Connection, key: PublicKey) {
  try {
    const a = await conn.getAccountInfo(key);
    return a ? { returned: true, len: a.data.length } : { returned: false };
  } catch (e: any) {
    return { returned: false, error: String(e?.message ?? e).slice(0, 120) };
  }
}

async function waitFor<T>(f: () => Promise<T | null | undefined | false>, timeoutMs: number, every = 200): Promise<T | null> {
  const end = ms() + timeoutMs;
  while (ms() < end) {
    try { const v = await f(); if (v) return v as T; } catch {}
    await sleep(every);
  }
  return null;
}

async function main() {
  const ver = await (await fetch(TEE_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getVersion" }) })).json();
  evidence.per_version = ver.result;
  try { await verifyTeeRpcIntegrity(TEE_URL); R.tee_attestation = "verified"; }
  catch (e: any) { R.tee_attestation = "failed: " + String(e?.message ?? e).slice(0, 160); }
  log("PER", JSON.stringify(ver.result), "attestation", R.tee_attestation);

  // ---------- Base layer setup ----------
  if (!(await base.getAccountInfo(seatPda))) {
    const ix = await program.methods.initSeat(session.publicKey).accounts({ owner: owner.publicKey } as any).instruction();
    R.init_seat = (await send(base, [ix], [owner], false)).sig;
  }
  if (!(await base.getAccountInfo(sessionToken))) {
    const data = Buffer.concat([Buffer.from([0xdf, 0xe9, 0x6c, 0x07, 0x41, 0xc2, 0xeb, 0x26]), Buffer.from([1, 0, 0, 0])]);
    const ix = new TransactionInstruction({ programId: SESSION_KEYS_ID, data, keys: [
      { pubkey: sessionToken, isSigner: false, isWritable: true },
      { pubkey: session.publicKey, isSigner: true, isWritable: true },
      { pubkey: owner.publicKey, isSigner: true, isWritable: true },
      { pubkey: owner.publicKey, isSigner: true, isWritable: false },
      { pubkey: PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ] });
    R.create_session_v2 = (await send(base, [ix], [owner, session], false)).sig;
  }
  R.session_key_base_lamports = await base.getBalance(session.publicKey);

  const seatInfo = await base.getAccountInfo(seatPda);
  if (seatInfo && !seatInfo.owner.equals(DELEGATION_PROGRAM_ID)) {
    const ix = await program.methods.delegateSeat().accountsPartial({
      owner: owner.publicKey, seat: seatPda,
      bufferSeat: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(seatPda, PROGRAM_ID),
      delegationRecordSeat: delegationRecordPdaFromDelegatedAccount(seatPda),
      delegationMetadataSeat: delegationMetadataPdaFromDelegatedAccount(seatPda),
    }).remainingAccounts([{ pubkey: TEE_VALIDATOR, isSigner: false, isWritable: false }]).instruction();
    R.delegate_seat = (await send(base, [ix], [owner], false)).sig;
  }
  log("seat delegated");

  // ---------- PER ----------
  const teeOwner = await teeConn(owner);
  const teeSession = await teeConn(session);
  const teeStranger = await teeConn(stranger);
  const teeAnon = await teeConn(null);

  const seatOnTee = await waitFor(() => teeOwner.getAccountInfo(seatPda), 30_000, 500);
  R.seat_visible_on_per = !!seatOnTee;

  const permission = permissionPdaFromAccount(seatPda);
  const permAccts = (signer: PublicKey) => ({
    signer, seat: seatPda, permission, permissionProgram: PERMISSION_PROGRAM_ID,
    ephemeralVault: EPHEMERAL_VAULT_ID, magicProgram: MAGIC_PROGRAM_ID,
  });
  {
    const ix = await program.methods.initSeatPermission().accountsPartial(permAccts(owner.publicKey)).instruction();
    const r = await send(teeOwner, [ix], [owner]);
    R.init_seat_permission = r;
  }
  // Make sure the session key is a member (a previous run may have revoked it).
  {
    const ix = await program.methods.setSeatMembers(true).accountsPartial(permAccts(owner.publicKey)).instruction();
    R.restore_session_member = await send(teeOwner, [ix], [owner]);
  }

  // S0: zero-SOL session key signs and pays on the PER.
  try {
    const ix = await program.methods.touch().accountsPartial({ signer: session.publicKey, seat: seatPda, sessionToken }).instruction();
    R.s0_touch_by_zero_sol_session_key = { ok: true, ...(await send(teeSession, [ix], [session])) };
  } catch (e: any) {
    R.s0_touch_by_zero_sol_session_key = { ok: false, error: String(e?.message ?? e).slice(0, 300) };
  }
  try {
    const ix = await program.methods.touch().accountsPartial({ signer: stranger.publicKey, seat: seatPda, sessionToken: null }).instruction();
    await send(teeStranger, [ix], [stranger], false);
    R.s0_touch_by_stranger = "ACCEPTED (bad)";
  } catch { R.s0_touch_by_stranger = "rejected (good)"; }

  // S1: VRF request; callback writes the private seat.
  const before = decodeSeat((await teeOwner.getAccountInfo(seatPda))!.data);
  const seed = Buffer.from(nacl.randomBytes(32));
  {
    const ix = await program.methods.requestDeal([...seed]).accountsPartial({
      payer: owner.publicKey, seat: seatPda, oracleQueue: EPHEMERAL_QUEUE, programIdentity: identityPda,
      vrfProgram: VRF_PROGRAM_ID, slotHashes: SYSVAR_SLOT_HASHES_PUBKEY, systemProgram: SystemProgram.programId,
    }).instruction();
    const r = await send(teeOwner, [ix], [owner]);
    const t0 = ms();
    const after = await waitFor(async () => {
      const a = await teeOwner.getAccountInfo(seatPda);
      const s = a && decodeSeat(a.data);
      return s && s.deals > before.deals ? s : null;
    }, 20_000, 50);
    const cards: number[] | null = after ? Array.from(after.cards as number[]) : null;
    R.s1_vrf = {
      request_sig: r.sig, request_confirm_ms: r.ms,
      callback_landed: !!after, callback_after_confirm_ms: after ? ms() - t0 : null,
      cards_valid: !!cards && cards.every((c) => c >= 1 && c <= 20) && cards[0] !== cards[1],
    };
    R.s1_request_sig_for_log_check = r.sig;
  }

  // S3: who can read the private seat.
  R.s3_reads = {
    owner: await tryRead(teeOwner, seatPda),
    session_key: await tryRead(teeSession, seatPda),
    second_wallet: await tryRead(teeStranger, seatPda),
    unauthenticated: await tryRead(teeAnon, seatPda),
  };
  // Program-accounts scan by a stranger and anon must not include the seat.
  for (const [name, c] of [["second_wallet", teeStranger], ["unauthenticated", teeAnon]] as const) {
    try {
      const all = await c.getProgramAccounts(PROGRAM_ID);
      R[`s3_gpa_${name}`] = { includes_seat: all.some((a) => a.pubkey.equals(seatPda)), count: all.length };
    } catch (e: any) { R[`s3_gpa_${name}`] = { error: String(e?.message ?? e).slice(0, 120) }; }
  }
  // Transaction logs and messages of the VRF request as seen by others.
  for (const [name, c] of [["owner", teeOwner], ["second_wallet", teeStranger], ["unauthenticated", teeAnon]] as const) {
    try {
      const tx = await c.getTransaction(R.s1_request_sig_for_log_check, { maxSupportedTransactionVersion: 0 });
      R[`s3_tx_${name}`] = tx ? { returned: true, log_lines: tx.meta?.logMessages?.length ?? 0, account_keys: tx.transaction.message.staticAccountKeys?.length ?? null } : { returned: false };
    } catch (e: any) { R[`s3_tx_${name}`] = { returned: false, error: String(e?.message ?? e).slice(0, 120) }; }
  }
  // Simulation by a stranger that touches the seat must not return its data.
  try {
    const ix = await program.methods.touch().accountsPartial({ signer: stranger.publicKey, seat: seatPda, sessionToken: null }).instruction();
    const tx = new Transaction().add(ix); tx.feePayer = stranger.publicKey;
    tx.recentBlockhash = (await teeStranger.getLatestBlockhash()).blockhash; tx.sign(stranger);
    const sim = await teeStranger.simulateTransaction(tx, undefined, [seatPda]);
    const acc = sim.value.accounts?.[0];
    R.s3_simulate_second_wallet = { err: !!sim.value.err, returned_seat_data: !!acc && !!acc.data };
  } catch (e: any) { R.s3_simulate_second_wallet = { error: String(e?.message ?? e).slice(0, 120) }; }
  // Subscription by a stranger: does an update to the seat leak?
  {
    let leaked = false;
    let subId: number | null = null;
    try {
      subId = teeStranger.onAccountChange(seatPda, () => { leaked = true; }, { commitment: "confirmed" });
      await sleep(1500);
      const ix = await program.methods.touch().accountsPartial({ signer: owner.publicKey, seat: seatPda, sessionToken: null }).instruction();
      await send(teeOwner, [ix], [owner]);
      await sleep(3000);
      R.s3_subscription_second_wallet = { received_update: leaked };
    } catch (e: any) { R.s3_subscription_second_wallet = { error: String(e?.message ?? e).slice(0, 120) }; }
    if (subId !== null) await teeStranger.removeAccountChangeListener(subId).catch(() => {});
  }

  // Revoke the session key; it must lose read access.
  {
    try {
      const ix = await program.methods.setSeatMembers(false).accountsPartial(permAccts(session.publicKey)).instruction();
      await send(teeSession, [ix], [session], false);
      R.s3_session_key_edits_members = "ACCEPTED (bad)";
    } catch { R.s3_session_key_edits_members = "rejected (good)"; }
    const ix = await program.methods.setSeatMembers(false).accountsPartial(permAccts(owner.publicKey)).instruction();
    R.s3_revoke = await send(teeOwner, [ix], [owner]);
    await sleep(1000);
    const teeSession2 = await teeConn(session);
    R.s3_reads_after_revoke = { session_key_existing_token: await tryRead(teeSession, seatPda), session_key_new_token: await tryRead(teeSession2, seatPda), owner: await tryRead(teeOwner, seatPda) };
  }
  // Base copy of the seat must still be the undealt one (never committed).
  {
    const b = await base.getAccountInfo(seatPda);
    R.s3_base_seat_cards_zero = !!b && b.data[8 + 64] === 0 && b.data[8 + 65] === 0;
  }

  // ---------- S2: price capture ----------
  if (!(await base.getAccountInfo(capturePda))) {
    const ix = await program.methods.initCapture().accounts({ authority: owner.publicKey } as any).instruction();
    R.init_capture = (await send(base, [ix], [owner], false)).sig;
  }
  if (!(await base.getAccountInfo(capturePda))!.owner.equals(DELEGATION_PROGRAM_ID)) {
    const ix = await program.methods.delegateCapture().accountsPartial({
      authority: owner.publicKey, capture: capturePda,
      bufferCapture: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(capturePda, PROGRAM_ID),
      delegationRecordCapture: delegationRecordPdaFromDelegatedAccount(capturePda),
      delegationMetadataCapture: delegationMetadataPdaFromDelegatedAccount(capturePda),
    }).remainingAccounts([{ pubkey: TEE_VALIDATOR, isSigner: false, isWritable: false }]).instruction();
    R.delegate_capture = (await send(base, [ix], [owner], false)).sig;
  }
  await waitFor(() => teeOwner.getAccountInfo(capturePda), 30_000, 500);

  const feedPublish = async () => {
    const a = await teeAnon.getAccountInfo(FEED);
    return Number(a!.data.readBigInt64LE(93));
  };
  let landed = 0, missed = 0;
  const lateness: number[] = [];
  const confirm: number[] = [];
  const errors: Record<string, number> = {};
  for (let i = 0; i < CAPTURE_RUNS; i++) {
    const target = (await feedPublish()) + 1;
    const arm = await program.methods.armCapture(1, new anchor.BN(target)).accountsPartial({ signer: owner.publicKey, capture: capturePda }).instruction();
    await send(teeOwner, [arm], [owner]);
    // Wait for the feed to reach the target, then capture.
    await waitFor(async () => (await feedPublish()) >= target, 5000, 50);
    const cap = await program.methods.capturePrice(1).accountsPartial({ signer: owner.publicKey, capture: capturePda, feed: FEED }).instruction();
    if (CAPTURE_MODE === "burst") {
      // Fire up to 8 distinct capture txs ~150 ms apart; write-once makes extras no-ops.
      const t0 = ms();
      const { blockhash } = await teeOwner.getLatestBlockhash();
      for (let k = 0; k < 8; k++) {
        const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 + k }), cap);
        tx.feePayer = owner.publicKey; tx.recentBlockhash = blockhash; tx.sign(owner);
        teeOwner.sendRawTransaction(tx.serialize(), { skipPreflight: true }).catch(() => {});
        const c = coder.accounts.decode("Capture", (await teeOwner.getAccountInfo(capturePda))!.data);
        if (Number(c.prices[1]) > 0) break;
        await sleep(150);
      }
      const got = await waitFor(async () => {
        const c = coder.accounts.decode("Capture", (await teeOwner.getAccountInfo(capturePda))!.data);
        return Number(c.prices[1]) > 0 ? c : null;
      }, 3000, 50);
      if (got) { landed++; lateness.push(Number(got.publish_times[1]) - target); confirm.push(ms() - t0); }
      else { missed++; errors["no capture within 3 s"] = (errors["no capture within 3 s"] ?? 0) + 1; }
      continue;
    }
    try {
      const r = await send(teeOwner, [cap], [owner], false);
      const c = coder.accounts.decode("Capture", (await teeOwner.getAccountInfo(capturePda))!.data);
      if (Number(c.prices[1]) > 0) { landed++; lateness.push(Number(c.publish_times[1]) - target); confirm.push(r.ms); }
      else missed++;
    } catch (e: any) {
      missed++;
      const m = String(e?.message ?? e).match(/(TooEarly|Stale|BadFeed|WrongFeed|custom program error: 0x[0-9a-f]+)/)?.[0] ?? "other";
      errors[m] = (errors[m] ?? 0) + 1;
    }
  }
  confirm.sort((a, b) => a - b);
  const pct = (p: number) => confirm.length ? confirm[Math.min(confirm.length - 1, Math.floor(p * confirm.length))] : null;
  R[`s2_capture_${CAPTURE_MODE}`] = {
    mode: CAPTURE_MODE === "burst" ? "up to 8 distinct txs 150 ms apart from feed >= target; ms = first send to observed write" : "one tx, confirmed; ms = send to confirm",
    runs: CAPTURE_RUNS, landed_in_window: landed, missed, errors,
    publish_minus_target_counts: lateness.reduce((m: Record<string, number>, v) => ((m[v] = (m[v] ?? 0) + 1), m), {}),
    capture_confirm_ms_p50: pct(0.5), capture_confirm_ms_p95: pct(0.95),
  };

  delete R.s1_request_sig_for_log_check;
  const out = path.join(here, "../../../evidence/devnet/spikes-s0-s3.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (fs.existsSync(out)) {
    const prev = JSON.parse(fs.readFileSync(out, "utf8"));
    for (const k of Object.keys(prev.results ?? {})) if (k.startsWith("s2_capture") && !(k in R)) R[k] = prev.results[k];
  }
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2) + "\n");
  log("evidence written", out);
  console.log(JSON.stringify(R, null, 2));
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
