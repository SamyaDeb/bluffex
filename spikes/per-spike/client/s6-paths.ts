// Two ways around the execution rule: can a foreign program be given a private account
// through an address lookup table, or by an instruction that a crank runs later?
// Only non-secret bytes (the seat number) are asserted. Costs a little base SOL; capped.
import { AddressLookupTableProgram, AddressLookupTableAccount, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { createDelegateInstruction, DELEGATION_PROGRAM_ID, MAGIC_PROGRAM_ID, EPHEMERAL_VAULT_ID } from "@magicblock-labs/ephemeral-rollups-sdk";
import bs58 from "bs58"; import { randomBytes } from "node:crypto"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { base, cards, coder, errMsg, EVIDENCE, house, HYDRA, IX_SYSVAR, log, observer, Obs, onBase, owner, per, PROGRAM, rawJson, sleep, stranger, submitWire, table, TEE_VALIDATOR, waitFor } from "./s6-lib.js";
const CAP = 20_000_000, LH = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
const lh = (t: PublicKey, off: number, v: number) => new TransactionInstruction({ programId: LH, keys: [{ pubkey: t, isSigner: false, isWritable: false }], data: Buffer.from([2, 0, off, 1, v, 0]) });
const file = path.join(os.homedir(), ".config/solana/market-holdem/spike/s6-sponsor.json"); // throwaway, outside the repo
if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 });
const sponsor = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
const ticker = PublicKey.findProgramAddressSync([Buffer.from("ticker"), owner.publicKey.toBuffer()], PROGRAM)[0];
const u64 = (n: number | bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const out: any = { program: "Lighthouse", lookup_table: [], hydra_crank: [], magic_task: [] };
(async () => {
  const start = await base.getBalance(owner.publicKey), S = await observer("stranger", stranger), A = await observer("no_auth", null);
  const spent = async () => start - (await base.getBalance(owner.publicKey));
  const tk = table.toBytes()[0];
  // An instruction anyone can watch: the S5 ticker counts its calls in a public account.
  const tick = new TransactionInstruction({ programId: PROGRAM, keys: [{ pubkey: ticker, isSigner: false, isWritable: true }, { pubkey: IX_SYSVAR, isSigner: false, isWritable: false }], data: coder.instruction.encode("advance", {}) });
  const ticks = async () => { const v = (await rawJson(S, "getAccountInfo", [ticker.toBase58(), { encoding: "base64", commitment: "processed" }])).result.value; return Number((coder.accounts.decode("Ticker", Buffer.from(v.data[0], "base64")) as any).calls); };
  const status = async (o: Obs, sig: string, r: any) => { if (r.error) return "refused: " + (r.error.message ?? r.error); const st: any = await waitFor(async () => (await rawJson(o, "getSignatureStatuses", [[sig]])).result?.value?.[0], 8000, 100); return !st ? "accepted, never landed" : st.err ? "ran, failed " + JSON.stringify(st.err) : "ran, ok"; };

  // 1. Lookup table
  const [mk, alt] = AddressLookupTableProgram.createLookupTable({ authority: owner.publicKey, payer: owner.publicKey, recentSlot: (await base.getSlot("finalized")) });
  await onBase([mk, AddressLookupTableProgram.extendLookupTable({ payer: owner.publicKey, authority: owner.publicKey, lookupTable: alt, addresses: [house, cards[1]] })]);
  log("lookup table made"); await sleep(20_000);
  const tableAcc = (await base.getAddressLookupTable(alt)).value as AddressLookupTableAccount;
  for (const [name, i] of [["public account, true", lh(house, 8, tk)], ["public account, wrong", lh(house, 8, tk ^ 1)], ["PRIVATE account, true", lh(cards[1], 40, 1)], ["PRIVATE account, wrong", lh(cards[1], 40, 2)], ["PRIVATE account next to owner-program instruction", [tick, lh(cards[1], 40, 1)]]] as [string, any][]) for (const o of [S, A]) {
    const bh = (await rawJson(S, "getLatestBlockhash", [])).result.value.blockhash;
    const m = new TransactionMessage({ payerKey: stranger.publicKey, recentBlockhash: bh, instructions: [i].flat() }).compileToV0Message([tableAcc]);
    const tx = new VersionedTransaction(m); tx.sign([stranger]); const wire = Buffer.from(tx.serialize()).toString("base64");
    const loaded = m.addressTableLookups.reduce((n, l) => n + l.readonlyIndexes.length + l.writableIndexes.length, 0);
    const result = await status(S, bs58.encode(tx.signatures[0]), JSON.parse(await submitWire(o, wire)));
    const sim = await rawJson(o, "simulateTransaction", [wire, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true }]); const v = sim.result?.value;
    const simulated = sim.error ? "refused: " + (sim.error.message ?? sim.error) : `err=${JSON.stringify(v.err)} logs=${v.logs?.length ?? 0}`;
    out.lookup_table.push({ case: name, sender: o.name, accounts_from_table: loaded, result, simulated }); log("ALT |", o.name, "|", name, "| loaded", loaded, "|", result, "| sim", simulated);
  }
  log("spent so far", await spent());

  // 2. A delegated throwaway wallet, so a foreign sender can pay crank rent on the PER.
  if (!(await base.getAccountInfo(sponsor.publicKey))?.owner.equals(DELEGATION_PROGRAM_ID)) {
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: owner.publicKey, toPubkey: sponsor.publicKey, lamports: 3_000_000 }), SystemProgram.assign({ accountPubkey: sponsor.publicKey, programId: DELEGATION_PROGRAM_ID }),
      createDelegateInstruction({ payer: owner.publicKey, delegatedAccount: sponsor.publicKey, ownerProgram: SystemProgram.programId, validator: TEE_VALIDATOR }));
    const bh = await base.getLatestBlockhash(); tx.feePayer = owner.publicKey; tx.recentBlockhash = bh.blockhash; tx.sign(owner, sponsor);
    const sig = await base.sendRawTransaction(tx.serialize()); const c = await base.confirmTransaction({ signature: sig, ...bh }); if (c.value.err) throw new Error("sponsor " + JSON.stringify(c.value.err));
  }
  const total = await spent(); log("spent so far", total); if (total > CAP) throw new Error("over the cap");
  const P = await observer("sponsor", sponsor); await waitFor(async () => (await rawJson(P, "getAccountInfo", [sponsor.publicKey.toBase58(), { encoding: "base64" }])).result?.value, 30_000);
  const enc = (i: TransactionInstruction) => Buffer.concat([Buffer.from([i.keys.length]), u16(i.data.length), i.programId.toBuffer(), ...i.keys.flatMap((k) => [Buffer.from([k.isWritable ? 2 : 0]), k.pubkey.toBuffer()]), i.data]);
  const sets: [string, TransactionInstruction[]][] = [["control: tick only", [tick]], ["public account, true", [lh(house, 8, tk), tick]], ["public account, wrong", [lh(house, 8, tk ^ 1), tick]], ["PRIVATE account, true", [lh(cards[1], 40, 1), tick]], ["PRIVATE account, wrong", [lh(cards[1], 40, 2), tick]]];
  for (const [name, ixs] of sets) {
    const seed = randomBytes(32), crank = PublicKey.findProgramAddressSync([Buffer.from("crank"), sponsor.publicKey.toBuffer(), seed], HYDRA)[0], slot = (await rawJson(P, "getSlot", [])).result;
    const create = new TransactionInstruction({ programId: HYDRA, keys: [{ pubkey: sponsor.publicKey, isSigner: true, isWritable: true }, { pubkey: crank, isSigner: false, isWritable: true }, { pubkey: EPHEMERAL_VAULT_ID, isSigner: false, isWritable: true }, { pubkey: MAGIC_PROGRAM_ID, isSigner: false, isWritable: false }],
      data: Buffer.concat([Buffer.from([0]), seed, sponsor.publicKey.toBuffer(), u64(slot + 30), u64(25), u64(20), u64(0), u32(200_000), ...ixs.map(enc)]) });
    let scheduled = "ok", executed = 0; const t0 = await ticks();
    try { await per(P, [create]); } catch (e) { scheduled = errMsg(e).replace(/[1-9A-HJ-NP-Za-km-z]{60,}/g, "<sig>"); }
    if (scheduled === "ok") {
      await sleep(8000); const v = (await rawJson(P, "getAccountInfo", [crank.toBase58(), { encoding: "base64" }])).result?.value; executed = v ? Number(Buffer.from(v.data[0], "base64").readBigUInt64LE(96)) : -1;
      const cancel = new TransactionInstruction({ programId: HYDRA, keys: [{ pubkey: sponsor.publicKey, isSigner: true, isWritable: true }, { pubkey: crank, isSigner: false, isWritable: true }, { pubkey: sponsor.publicKey, isSigner: false, isWritable: true }, { pubkey: EPHEMERAL_VAULT_ID, isSigner: false, isWritable: true }, { pubkey: MAGIC_PROGRAM_ID, isSigner: false, isWritable: false }], data: Buffer.from([2]) });
      for (let i = 0; i < 4; i++) { try { await per(P, [cancel]); break; } catch (e) { log("cancel", errMsg(e)); await sleep(500); } }
      if ((await rawJson(P, "getAccountInfo", [crank.toBase58(), { encoding: "base64" }])).result?.value?.data?.[0]) log("CRANK STILL LIVE", crank.toBase58());
    }
    out.hydra_crank.push({ case: name, scheduled, crank_executed: executed, public_counter_moved: (await ticks()) - t0 }); log("HYDRA |", JSON.stringify(out.hydra_crank.at(-1)));
  }

  // 3. The native task scheduler in the Magic program (bincode).
  const ser = (i: TransactionInstruction) => Buffer.concat([i.programId.toBuffer(), u64(i.keys.length), ...i.keys.flatMap((k) => [k.pubkey.toBuffer(), Buffer.from([+k.isSigner, +k.isWritable])]), u64(i.data.length), i.data]);
  const CONTEXT = new PublicKey(process.env.TASK_CONTEXT ?? "MagicContext1111111111111111111111111111111");
  let id = BigInt(Date.now());
  for (const [name, ixs] of sets) for (const listed of [true, false]) {
    const tid = id++, t0 = await ticks(), refs = listed ? [...new Map(ixs.flatMap((i) => [...i.keys.map((k) => k.pubkey), i.programId]).map((k) => [k.toBase58(), k])).values()] : [];
    const sched = new TransactionInstruction({ programId: MAGIC_PROGRAM_ID, keys: [{ pubkey: sponsor.publicKey, isSigner: true, isWritable: true }, { pubkey: CONTEXT, isSigner: false, isWritable: true }, ...refs.map((pubkey) => ({ pubkey, isSigner: false, isWritable: pubkey.equals(ticker) }))],
      data: Buffer.concat([u32(6), u64(tid), u64(250), u64(10), u64(ixs.length), ...ixs.map(ser)]) });
    let scheduled = "ok"; try { await per(P, [sched]); } catch (e) { scheduled = errMsg(e).replace(/[1-9A-HJ-NP-Za-km-z]{60,}/g, "<sig>"); }
    if (scheduled === "ok") { await sleep(5000); await per(P, [new TransactionInstruction({ programId: MAGIC_PROGRAM_ID, keys: sched.keys.slice(0, 2), data: Buffer.concat([u32(7), u64(tid)]) })]).catch((e) => log("task cancel", errMsg(e))); }
    out.magic_task.push({ case: name, accounts_listed: listed, scheduled, public_counter_moved: (await ticks()) - t0 }); log("TASK |", JSON.stringify(out.magic_task.at(-1)));
  }
  await sleep(2000); const x = await ticks(); await sleep(3000); out.counter_still_moving_after_cancel = (await ticks()) - x;
  out.lamports_spent = await spent(); log("spent", out.lamports_spent, "still moving", out.counter_still_moving_after_cancel);
})().catch((e) => { out.error = errMsg(e); console.error("FAILED", out.error); }).finally(() => {
  const ev = JSON.parse(fs.readFileSync(EVIDENCE, "utf8")); (ev.runs.execution_rule_other_paths ??= []).push(out); fs.writeFileSync(EVIDENCE, JSON.stringify(ev, null, 2) + "\n"); process.exit(); });
