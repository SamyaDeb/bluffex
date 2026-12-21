// Phase 6 questions that MagicSVM cannot answer (doc 14). Usage: tsx probes.ts [name...]
//   attack      the scheduled-instruction attack of S6 on the game's own HoleCards
//   simulation  does simulating a forged request show whether a balance is big enough?
//   propagation how fast do Config and session changes on base reach the PER?
//   griefing    do lamports sent to a permission PDA block its creation?
//   late_lamports  and if they are sent after it exists, does the account stay private?
// Nothing private is printed or written: only yes/no, counts and timings.
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { Buffer } from "node:buffer";
import os from "node:os";
import {
  admin, appendRun, base, configKey, custody, decode, decodeCrank, deployer, EPHEMERAL_VAULT, errMsg, gameTable, gameError, HYDRA_PROGRAM, isNobody, ledgerKey, load, loadFile, log, MAGIC_PROGRAM, ms, nextNonce, observer, onBase,
  type Per, permissionKey, Player, PROGRAM_ID, QUEUE, randomBytes, SealKey, session as sessionKeys, sessionTokenKey, sleep, STATE, u64, waitFor, withdrawalKey,
} from "./lib.ts";

const { keys: t, ix } = gameTable(), D = await observer(deployer), strangerKey = Keypair.generate(), stranger = await observer(strangerKey), anon = await observer(null);
const A = load("player-a"), B = load("player-b"), want = process.argv.slice(2), results: any = { client: "packages/protocol" };
const bytes = async (o: Per, k: PublicKey) => { const d = (await o.account(k))?.data; return d ? Buffer.from(d) : null; };
const newSession = (w: Keypair, s: Keypair) => onBase([sessionKeys.create(w.publicKey, s.publicKey, deployer.publicKey, Math.floor(Date.now() / 1000) + 3600)], [w, s]);
const probe = async (name: string, f: () => Promise<any>) => { if (want.length && !want.includes(name)) return; try { results[name] = await f(); } catch (e) { results[name] = { error: errMsg(e) }; } log(name, JSON.stringify(results[name], null, 1)); };

async function player(wallet: Keypair) {
  const session = Keypair.generate(), w = wallet.publicKey;
  await newSession(wallet, session);
  await waitFor(() => D.account(sessionTokenKey(session.publicKey, w)), 30_000, 50);
  const W = await observer(wallet), X = await observer(session), l = (await W.read("PlayerLedger", ledgerKey(w)))!, seated = !isNobody(l.table);
  await W.send([custody.setSessionViewer(w, session.publicKey, seated ? { keys: t, seat: l.seat } : null)]);
  const seal = SealKey.generate(), p = new Player(X, w, t.id, QUEUE, seal);
  if (seated) await p.leave(l.seat);
  return { wallet, session, W, X, seal, p };
}

// ---------- the scheduled attack ----------
const LIGHTHOUSE = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
const byteIs = (k: PublicKey, offset: number, v: number) => new TransactionInstruction({ programId: LIGHTHOUSE, keys: [{ pubkey: k, isSigner: false, isWritable: false }], data: Buffer.from([2, 0, offset, 1, v, 0]) });
async function attack() {
  // The wallet S6 delegated to the TEE, so that a stranger can pay crank rent there.
  const sponsor = loadFile(`${os.homedir()}/.config/solana/market-holdem/spike/s6-sponsor.json`), P = await observer(sponsor);
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const enc = (i: TransactionInstruction) => Buffer.concat([Buffer.from([i.keys.length]), u16(i.data.length), i.programId.toBuffer(), ...i.keys.flatMap((k) => [Buffer.from([k.isWritable ? 2 : 0]), k.pubkey.toBuffer()]), i.data]);
  const ps = [await player(A), await player(B)], live: PublicKey[] = []; let own: PublicKey | null = null;
  const TRIES = 6;
  const schedule = async (name: string, i: TransactionInstruction, slot: number) => {
    const seed = randomBytes(32), crank = PublicKey.findProgramAddressSync([Buffer.from("crank"), sponsor.publicKey.toBuffer(), seed], HYDRA_PROGRAM)[0]; live.push(crank);
    const create = new TransactionInstruction({ programId: HYDRA_PROGRAM, keys: [{ pubkey: sponsor.publicKey, isSigner: true, isWritable: true }, { pubkey: crank, isSigner: false, isWritable: true }, { pubkey: EPHEMERAL_VAULT, isSigner: false, isWritable: true }, { pubkey: MAGIC_PROGRAM, isSigner: false, isWritable: false }],
      data: Buffer.concat([Buffer.from([0]), seed, sponsor.publicKey.toBuffer(), u64(BigInt(slot + 40)), u64(25n), u64(0n), u64(0n), u32(200_000), enc(i)]) });
    await P.send([create]); return [name, crank] as const;
  };
  const executed = async (c: PublicKey) => { const d = await bytes(P, c); return d ? Number(decodeCrank(d).executed) : null; };
  const out: any = { observer: "a wallet with no part in the game", rounds: [] };
  try {
    for (const [s, p] of ps.entries()) await p.p.sit(s);
    const old = (await D.read("Table", t.table))!.crank;
    await D.send([ix.ensureCrank(deployer.publicKey, randomBytes(32), isNobody(old) ? null : old)]);
    own = (await D.read("Table", t.table))!.crank;
    for (let round = 0; round < 3; round++) {
      const h0 = await waitFor(async () => { const h = (await D.read("Hand", t.hand))!; return h.state === STATE.SEEDING && h.submitted === 0 && h; }, 60_000, 30); if (!h0) throw new Error("no new hand");
      await Promise.all(ps.map((p, s) => p.p.submitEntropy(s, h0)));
      const h = await waitFor(async () => { const x = (await D.read("Hand", t.hand))!; return x.state === STATE.BETTING && x; }, 10_000, 30); if (!h) throw new Error("no deal");
      const data = (await bytes(ps[0].X, t.cards[0]))!, c = decode("HoleCards", data), opened = ps[0].seal.open(t.table, c, h.open[0])!; if (!opened) throw new Error("cannot open");
      // What the owner themselves can see in the account holds no card and no salt.
      const at = data.length - 32, plain = Buffer.concat([Buffer.from(Int8Array.from(opened.cards).buffer), opened.salt]);
      const same = [...plain].filter((b, i) => b === data[at + i]).length;
      const card = plain[0], slot = await P.call<number>("getSlot");
      const cases: [string, TransactionInstruction][] = [
        ["control: a public byte, right", byteIs(t.hand, 8, t.table.toBytes()[0])], ["control: a public byte, wrong", byteIs(t.hand, 8, t.table.toBytes()[0] ^ 1)],
        ["sealed byte, right", byteIs(t.cards[0], at, data[at])], ["sealed byte, wrong", byteIs(t.cards[0], at, data[at] ^ 1)],
        ...(card === data[at] ? [] : [["the real first card, where the cards are stored", byteIs(t.cards[0], at, card)] as [string, TransactionInstruction]]),
        ...(plain[2] === data[at + 2] ? [] : [["a real salt byte, where the salt is stored", byteIs(t.cards[0], at + 2, plain[2])] as [string, TransactionInstruction]]),
      ];
      const cranks = await Promise.all(cases.map(([n, i]) => schedule(n, i, slot).catch((e) => [`${n}: ${errMsg(e)}`, null] as const)));
      await sleep(TRIES * 250 + 700);
      const runs = Object.fromEntries(await Promise.all(cranks.map(async ([n, k]) => [n, k ? await executed(k) : null])));
      const still = await bytes(ps[0].X, t.cards[0]);
      out.rounds.push({ scheduled_runs: runs, account_unchanged_meanwhile: !!still?.equals(data), bytes_where_sealed_equals_plain: `${same} of 32 (about 0.1 expected by chance)`, plaintext_found_anywhere_in_the_account: data.includes(plain) || data.includes(Buffer.from(opened.salt)) });
    }
    const ok = (r: any) => { const x = r.scheduled_runs; return x["control: a public byte, right"] > 0 && x["control: a public byte, wrong"] === 0 && !(x["the real first card, where the cards are stored"] > 0) && !(x["a real salt byte, where the salt is stored"] > 0) && !r.plaintext_found_anywhere_in_the_account && r.account_unchanged_meanwhile; };
    out.leak_still_open = out.rounds.some((r: any) => r.scheduled_runs["sealed byte, right"] > 0 && r.scheduled_runs["sealed byte, wrong"] === 0);
    out.pass_no_plaintext_found = out.rounds.every(ok);
  } finally {
    for (const c of live) { const i = new TransactionInstruction({ programId: HYDRA_PROGRAM, keys: [{ pubkey: sponsor.publicKey, isSigner: true, isWritable: true }, { pubkey: c, isSigner: false, isWritable: true }, { pubkey: sponsor.publicKey, isSigner: false, isWritable: true }, { pubkey: EPHEMERAL_VAULT, isSigner: false, isWritable: true }, { pubkey: MAGIC_PROGRAM, isSigner: false, isWritable: false }], data: Buffer.from([2]) }); for (let n = 0; n < 3 && (await bytes(P, c)); n++) await P.send([i]).catch(() => sleep(300)); }
    out.attack_cranks_left = (await Promise.all(live.map((c) => bytes(P, c)))).filter(Boolean).length;
    // The crank finishes the hand, so leave first. It may only be stopped between hands (G22).
    for (const [s, p] of ps.entries()) if (!(await waitFor(() => p.p.leave(s), 90_000, 1000))) throw new Error("could not leave");
    if (own) await D.send([ix.cancelCrank(deployer.publicKey, own)]);
  }
  return out;
}
// ---------- forged simulation ----------
async function simulation() {
  const w = A.publicKey, n = nextNonce(), own = await observer(A), payer = deployer.publicKey;
  await onBase([custody.initWithdrawal(w, payer, n), custody.delegateWithdrawal(w, payer, n)], [A]);
  if (!(await waitFor(() => bytes(D, withdrawalKey(w, n)), 30_000))) throw new Error("request not on the PER");
  const have = (await own.read("PlayerLedger", ledgerKey(w)))!.available;
  const sim = async (o: Per, amount: bigint, payerKey: PublicKey) => {
    const bh = (await D.call("getLatestBlockhash")).value.blockhash, tx = new Transaction({ feePayer: payerKey, recentBlockhash: bh }).add(custody.requestWithdrawal(w, n, amount));
    const j = await o.call("simulateTransaction", [tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"), { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true }]).catch((e) => "refused: " + errMsg(e).slice(0, 110));
    if (typeof j === "string") return j;
    const v = j.value; return v.err ? `error ${gameError(v.err).name}, logs ${v.logs?.length ?? 0}` : `success, logs ${v.logs?.length ?? 0}`;
  };
  const out: any = {};
  for (const [name, o] of [["stranger", stranger], ["no_auth", anon], ["owner", own]] as [string, Per][]) out[name] = { exactly_the_balance: await sim(o, have, w), one_unit_more: await sim(o, have + 1n, w), paid_by_someone_else: await sim(o, have + 1n, strangerKey.publicKey) };
  out.balance_can_be_searched_by_a_stranger = ["stranger", "no_auth"].some((k) => out[k].exactly_the_balance !== out[k].one_unit_more);
  return out;
}

// ---------- base to PER ----------
async function propagation() {
  const out: any = { pause_ms: [], unpause_ms: [], session_revoked_ms: [] }, payer = deployer.publicKey;
  for (let i = 0; i < 3; i++) for (const on of [true, false]) {
    await onBase([admin.setPause(payer, on)]); const t0 = ms();
    const seen = await waitFor(async () => (await D.read("Config", configKey))!.paused === on, 60_000, 40);
    out[on ? "pause_ms" : "unpause_ms"].push(seen ? ms() - t0 : "not within 60 s");
  }
  for (let i = 0; i < 3; i++) {
    const s = Keypair.generate(), token = sessionTokenKey(s.publicKey, A.publicKey); await newSession(A, s);
    if (!(await waitFor(() => D.account(token), 30_000, 40))) throw new Error("token not on the PER");
    await onBase([sessionKeys.revoke(A.publicKey, s.publicKey, payer, false)], [A]);
    const t0 = ms(), gone = await waitFor(async () => !(await D.account(token)), 60_000, 40); out.session_revoked_ms.push(gone ? ms() - t0 : "still usable after 60 s");
  }
  out.measured_from = "the moment base shows the transaction confirmed (polled every 1.2 s), so real delays are up to about 1.5 s longer";
  return out;
}

// ---------- lamports sent to a permission address ----------
async function griefing() {
  const out: any[] = [];
  for (const funded of [false, true, false, true]) {
    const w = Keypair.generate(), l = ledgerKey(w.publicKey), permission = permissionKey(l), r: any = { stranger_sent_lamports_first: funded };
    out.push(r);
    await onBase([custody.initLedger(w.publicKey, deployer.publicKey, PublicKey.default), custody.delegateLedger(w.publicKey, deployer.publicKey)], [w]);
    if (funded) await onBase([SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: permission, lamports: await base.connection.getMinimumBalanceForRentExemption(0) })]);
    const t0 = ms(); r.ledger_visible_on_per_ms = (await waitFor(() => bytes(D, l), 20_000)) ? ms() - t0 : "not within 20 s";
    r.create_permission = await D.send([custody.initLedgerPermission(w.publicKey)]).then(() => "created", (e) => errMsg(e).replace(/[1-9A-HJ-NP-Za-km-z]{60,}/g, "<sig>"));
    const W = await observer(w); await sleep(1500);
    Object.assign(r, { owner_reads_ledger: !!(await bytes(W, l)), stranger_reads_ledger: !!(await bytes(stranger, l)) });
    const v = await W.account(permission); r.permission_account = v ? { owner: v.owner.toBase58(), bytes: v.data.length } : null;
  }
  return out;
}

/** The same transfer after the permission exists: does the account stay private? */
async function late_lamports() {
  const w = Keypair.generate(), l = ledgerKey(w.publicKey), permission = permissionKey(l), W = await observer(w), out: any[] = [];
  await onBase([custody.initLedger(w.publicKey, deployer.publicKey, PublicKey.default), custody.delegateLedger(w.publicKey, deployer.publicKey)], [w]);
  if (!(await waitFor(() => bytes(D, l), 30_000))) throw new Error("ledger not on the PER");
  await D.send([custody.initLedgerPermission(w.publicKey)]);
  const look = async (when: string) => {
    const v = await W.account(permission);
    const [o, s, a] = await Promise.all([W, stranger, anon].map(async (x) => !!(await bytes(x, l))));
    out.push({ when, permission_owner: v?.owner.toBase58() ?? null, owner_reads: o, stranger_reads: s, no_auth_reads: a });
  };
  await look("before");
  await onBase([SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: permission, lamports: await base.connection.getMinimumBalanceForRentExemption(0) })]);
  for (const wait of [1, 10, 30]) { await sleep(wait * 1000); await look(`${wait} s later`); }
  await W.send([custody.setSessionViewer(w.publicKey, Keypair.generate().publicKey, null)]).then(() => out.push({ member_update_still_works: true }), (e) => out.push({ member_update_still_works: errMsg(e).slice(0, 80) }));
  await look("after a member update");
  return { steps: out, stays_private: out.filter((x) => x.when).every((x) => !x.stranger_reads && !x.no_auth_reads), keeps_working: out.filter((x) => x.when).every((x) => x.owner_reads) };
}

await probe("late_lamports", late_lamports); await probe("simulation", simulation); await probe("propagation", propagation); await probe("griefing", griefing); await probe("attack", attack);
appendRun("phase6-probes.json", "Phase 6 probes on devnet and devnet-tee. Every run is appended.", { program_id: PROGRAM_ID.toBase58(), ...results });
process.exit(0);
