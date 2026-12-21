// Maps when the PER lets a private account into a transaction. Non-secret bytes only
// (seat number, table key), so no private value is used as a guess.
import { Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, SystemProgram } from "@solana/web3.js";
import bs58 from "bs58"; import fs from "node:fs";
import { raw, rawJson, read, hand, house, table, cards, entropy, deck, EVIDENCE, ix, log, sign, submitWire, waitFor, HYDRA, PROGRAM, Needles, Obs, Tap, sleep } from "./s6-lib.js";
import { permissionPdaFromAccount } from "@magicblock-labs/ephemeral-rollups-sdk";
import { world, stop } from "./s6-s7.js";
const LH = new PublicKey("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95"), CB = new PublicKey("ComputeBudget111111111111111111111111111111");
const T = (pubkey: PublicKey, isWritable = false) => ({ pubkey, isSigner: false, isWritable });
const lh = (t: PublicKey, off: number, v: number, extra: PublicKey[] = [], w = false) => new TransactionInstruction({ programId: LH, keys: [T(t, w), ...extra.map((k) => T(k))], data: Buffer.from([2, 0, off, 1, v, 0]) });
(async () => {
  const w = await world(); await stop(w);
  for (let s = 0; s < 4; s++) { const { sig, wire } = await sign(w.o, [await ix.setSeat(s, w.players[s].kp!.publicKey)]); await submitWire(w.o, wire); await waitFor(async () => (await rawJson(w.o, "getSignatureStatuses", [[sig]])).result?.value?.[0], 8000); }
  const out: any[] = [], S = w.stranger, me = S.kp!.publicKey, tk = table.toBytes()[0];
  const go = async (name: string, o: Obs, ixs: TransactionInstruction[], wire?: { sig: string; wire: string }) => {
    const x = wire ?? (await sign(o, ixs)); const r = JSON.parse(await submitWire(o, x.wire)); let res: string;
    if (r.error) res = "refused: " + r.error.message; else { const st: any = await waitFor(async () => (await rawJson(o, "getSignatureStatuses", [[x.sig]])).result?.value?.[0], 6000, 100); res = !st ? "accepted, never landed" : st.err ? "RAN, failed " + JSON.stringify(st.err) : "RAN, ok"; }
    out.push({ case: name, sender: o.name, result: res }); log(o.name, "|", name, "|", res);
  };
  const cu = new TransactionInstruction({ programId: CB, keys: [], data: Buffer.from([2, 0, 0x35, 0x0c, 0]) });
  const probe = (t: PublicKey) => ix.probe(me, t, 40, Buffer.from([1]));
  await go("foreign program, public account", S, [lh(house, 8, tk)]);
  await go("foreign program, private cards", S, [lh(cards[1], 40, 1)]);
  await go("foreign program, private deck", S, [lh(deck, 8, tk)]);
  await go("owner program, private cards", S, [await probe(cards[1])]);
  await go("owner program + compute budget", S, [cu, await probe(cards[1])]);
  await go("owner program reads private; foreign ix on public account", S, [await probe(cards[1]), lh(house, 8, tk)]);
  await go("owner program reads private; foreign ix on same private", S, [await probe(cards[1]), lh(cards[1], 40, 1)]);
  await go("foreign ix on same private first, then owner program", S, [lh(cards[1], 40, 1), await probe(cards[1])]);
  await go("foreign ix, private as an extra account", S, [lh(house, 8, tk, [cards[1]])]);
  await go("foreign ix, private account writable", S, [lh(cards[1], 40, 1, [], true)]);
  await go("foreign ix on the public permission account", S, [lh(permissionPdaFromAccount(cards[1]), 0, 0)]);
  await go("system transfer to private account", S, [SystemProgram.transfer({ fromPubkey: me, toPubkey: cards[1], lamports: 0 })]);
  await go("hydra program given private account", S, [new TransactionInstruction({ programId: HYDRA, keys: [T(cards[1])], data: Buffer.from([255]) })]);
  await go("foreign program, another seat's cards", w.players[0], [lh(cards[1], 40, 1)]);
  await go("foreign program, own cards", w.players[1], [lh(cards[1], 40, 1)]);
  await go("foreign program, private cards", w.o, [lh(cards[1], 40, 1)]);
  const bh = (await rawJson(S, "getLatestBlockhash", [])).result.value.blockhash;
  const v0 = new VersionedTransaction(new TransactionMessage({ payerKey: me, recentBlockhash: bh, instructions: [lh(cards[1], 40, 1)] }).compileToV0Message()); v0.sign([S.kp!]);
  await go("v0 transaction, foreign program, private cards", S, [], { sig: bs58.encode(v0.signatures[0]), wire: Buffer.from(v0.serialize()).toString("base64") });
  const x = await sign(S, [lh(cards[1], 40, 1)]); await go("same as stranger but sent with no token", w.anon, [], x);
  for (const [n, i] of [["private", lh(cards[1], 40, 1)], ["public", lh(house, 8, tk)]] as const) { const s = await sign(S, [i]); const r = JSON.parse(await raw(S, "simulateTransaction", [s.wire, { encoding: "base64", innerInstructions: true, accounts: { encoding: "base64", addresses: [cards[1].toBase58()] } }])); const v = r.result?.value; const res = r.error ? "refused: " + r.error.message : `err=${JSON.stringify(v.err)} logs=${v.logs?.length} cu=${v.unitsConsumed} account=${v.accounts?.[0] ? "RETURNED" : "null"}`; out.push({ case: "simulate foreign program, " + n, sender: "stranger", result: res }); log("simulate", n, res); }
  const ev = JSON.parse(fs.readFileSync(EVIDENCE, "utf8")); ev.runs.execution_access_rule = { program: "Lighthouse, a third-party program already on devnet", note: "Only non-secret bytes were asserted", cases: out }; fs.writeFileSync(EVIDENCE, JSON.stringify(ev, null, 2) + "\n"); process.exit();
})().catch((e) => { console.error(String(e).slice(0, 300)); process.exit(1); });
