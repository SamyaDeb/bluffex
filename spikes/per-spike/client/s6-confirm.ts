// 1. Can a third-party program, called by a stranger, read our private account? Uses only
//    non-secret bytes of it (seat number, table key). 2. Is the VRF callback readable by anyone?
import { PublicKey, TransactionInstruction } from "@solana/web3.js"; import bs58 from "bs58"; import { createHash } from "node:crypto";
import { base, observer, owner, per, ix, raw, rawJson, read, hand, house, table, cards, entropy, deck, sleep, log, errMsg, state, PROGRAM, VRF, QUEUE, identity, recompute } from "./s6-lib.js";
import { world, deals, startCrank, cancelAll, stop } from "./s6-s7.js";
const LH = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
const assertU8 = (target: PublicKey, off: number, v: number) => new TransactionInstruction({ programId: LH, keys: [{ pubkey: target, isSigner: false, isWritable: false }], data: Buffer.from([2, 0, off, 1, v, 0]) });
(async () => {
  const w = await world(); const L = await base.getAccountInfo(LH);
  log("lighthouse on devnet:", !!L?.executable);
  const run = async (o: any, label: string, t: PublicKey, off: number, v: number) => { try { log(o.name, label, "PASSED", await per(o, [assertU8(t, off, v)])); } catch (e) { log(o.name, label, errMsg(e)); } };
  if (L?.executable) {
    const tk = table.toBytes()[0];
    await run(w.stranger, "public house, table byte, true", house, 8, tk); await run(w.stranger, "public house, table byte, wrong", house, 8, tk ^ 1);
    await run(w.stranger, "PRIVATE cards1, seat, true", cards[1], 40, 1); await run(w.stranger, "PRIVATE cards1, seat, wrong", cards[1], 40, 2);
    await run(w.stranger, "PRIVATE entropy2, seat, true", entropy[2], 40, 2); await run(w.stranger, "PRIVATE entropy2, seat, wrong", entropy[2], 40, 3);
    log("rpc read of cards1 as stranger:", (await raw(w.stranger, "getAccountInfo", [cards[1].toBase58(), { encoding: "base64" }])).includes('"value":null') ? "null" : "NOT NULL");
  }
  for (const [n, f] of [["curve25519 syscalls", "7rcw5UtqgDTBBv2EcynNfYckgdAaH1MAsCjKgXMkN7Ri"]]) log(n, "devnet", !!(await base.getAccountInfo(new PublicKey(f))), "per", !!(await rawJson(w.anon, "getAccountInfo", [f, { encoding: "base64" }])).result?.value);
  // Callback visibility, with players given no transaction flags.
  await stop(w); for (let s = 0; s < 4; s++) await per(w.o, [await ix.setSeat(s, w.players[s].kp!.publicKey, 0)]);
  await startCrank(w.o, 25, 0);
  const all = [...w.players, w.o, w.stranger, w.anon], keys = [hand, table, deck, ...cards, ...entropy, PROGRAM, VRF, QUEUE, identity], seen = new Set<string>(); let on = true;
  const poll = Promise.all(all.map(async (o) => { while (on) { for (const k of keys) for (const x of (await rawJson(o, "getSignaturesForAddress", [k.toBase58(), { limit: 100 }])).result ?? []) seen.add(x.signature); await sleep(50); } }));
  const ds = await deals(w, 5, 2); await sleep(1500); on = false; await poll;
  const cb = createHash("sha256").update("global:s6_deal_callback").digest().subarray(0, 8);
  const kinds: Record<string, number> = {}; let callbacks = 0, correct = 0;
  for (const s of seen) for (const o of all) {
    const r = (await rawJson(o, "getTransaction", [s, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }])).result;
    const msg = r?.transaction?.message, kn = !r ? "null" : msg.accountKeys.length ? "readable" : "blank"; kinds[o.name + " " + kn] = (kinds[o.name + " " + kn] ?? 0) + 1;
    for (const i of [...(msg?.instructions ?? []), ...(r?.meta?.innerInstructions ?? []).flatMap((x: any) => x.instructions)]) {
      const d = Buffer.from(bs58.decode(i.data)); if (!d.subarray(0, 8).equals(cb)) continue;
      callbacks++; log("CALLBACK READABLE by", o.name, "cu", r.meta.computeUnitsConsumed);
      for (const q of ds) for (let b = 0; b < 4; b++) if (q.hand && recompute(d.subarray(8, 40), q.entropy, q.n, b).commitment.equals(Buffer.from(q.hand.commitment))) correct++;
    }
  }
  log("deals", ds.length, "dealt", ds.filter((d) => d.hand).length, "signatures", seen.size, JSON.stringify(kinds), "readable callbacks", callbacks, "deck recomputed", correct);
  for (const d of ds) d.entropy.forEach((e) => e.fill(0));
  await cancelAll(w.o); process.exit();
})().catch(async (e) => { console.error(errMsg(e)); await cancelAll(await observer("owner", owner)); process.exit(1); });
