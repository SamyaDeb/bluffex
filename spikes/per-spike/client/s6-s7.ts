// Devnet-tee run of spikes S6 (real deal, privacy) and S7 (crank capture).
// Usage: tsx s6-s7.ts setup | smoke | deal | privacy | capture | crank | cleanup
// Evidence holds pass/fail, counts, timings, sizes and signatures only. Every full run
// is appended, never replaced. Every crank is recorded before it is created and
// cancelled on exit, also after a failure.

import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { verifyTeeRpcIntegrity, permissionPdaFromAccount, DELEGATION_PROGRAM_ID } from "@magicblock-labs/ephemeral-rollups-sdk";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import {
  base, cards, coder, crankPda, deck, entropy, errMsg, EVIDENCE, hand, house, ix, log, ms, Needles, Obs, observer, onBase, owner, per, QUEUE, VRF as VRF_ID,
  PROGRAM, raw, rawJson, read, recompute, saveState, sign, sleep, state, STATE, stranger, submitWire, summary, table, Tap, TEE_URL, waitFor,
} from "./s6-lib.js";

const step = process.argv[2];
export const CU_LIMIT = 250_000;
const ev: Record<string, any> = fs.existsSync(EVIDENCE) ? JSON.parse(fs.readFileSync(EVIDENCE, "utf8"))
  : { program_id: PROGRAM.toBase58(), cluster: "devnet", per: TEE_URL, table: table.toBase58(), setup: {}, runs: {} };
const save = () => fs.writeFileSync(EVIDENCE, JSON.stringify(ev, null, 2) + "\n");
const record = (kind: string, run: any) => { (ev.runs[kind] ??= []).push(run); save(); console.log(JSON.stringify(run, null, 1)); };

// ---------- cranks ----------
export async function startCrank(o: Obs, interval: number, remaining: number) {
  const seed = randomBytes(32), crank = crankPda(seed);
  state.cranks.push(crank.toBase58()); saveState();
  const sig = await per(o, [await ix.schedule(seed, interval, remaining, CU_LIMIT)]);
  return { crank, sig };
}
/** Hydra header: next_exec_slot at 64, interval 72, remaining 80, executed 96. */
export async function crankInfo(o: Obs, crank: PublicKey) {
  const v = (await rawJson(o, "getAccountInfo", [crank.toBase58(), { encoding: "base64", commitment: "processed" }])).result?.value;
  if (!v || !v.data[0]) return null;
  const d = Buffer.from(v.data[0], "base64");
  return { next: Number(d.readBigUInt64LE(64)), remaining: d.readBigUInt64LE(80), executed: Number(d.readBigUInt64LE(96)), bytes: d.length };
}
export async function cancelAll(o: Obs) {
  const left: string[] = [];
  for (const c of state.cranks) {
    const key = new PublicKey(c);
    for (let i = 0; i < 4 && (await crankInfo(o, key)); i++) { try { await per(o, [await ix.cancel(key)]); } catch (e) { log("cancel:", errMsg(e)); } await sleep(300); }
    if (await crankInfo(o, key)) left.push(c);
  }
  state.cranks = left; saveState();
  if (left.length) log("CRANKS STILL LIVE", left); else log("no cranks live");
  return left.length;
}

// ---------- setup ----------
async function setup() {
  const before = await base.getBalance(owner.publicKey);
  const S: Record<string, any> = ev.setup;
  if (!(await base.getAccountInfo(table))) S.init_table = await onBase([await ix.initTable()]);
  for (let s = 0; s < 4; s++) if (!(await base.getAccountInfo(cards[s]))) (S.init_seats ??= []).push(await onBase([await ix.initSeat(s)]));
  const all: [string, number, PublicKey][] = [["table", 0, table], ["hand", 0, hand], ["house", 0, house], ["deck", 0, deck],
    ...cards.map((c, s) => ["cards", s, c] as [string, number, PublicKey]), ...entropy.map((c, s) => ["entropy", s, c] as [string, number, PublicKey])];
  for (const [kind, s, key] of all) {
    if ((await base.getAccountInfo(key))!.owner.equals(DELEGATION_PROGRAM_ID)) continue;
    (S.delegate ??= []).push(await onBase([await ix.delegate(kind, s, key)]));
  }
  const o = await observer("owner", owner);
  for (const [kind, s, key] of all.slice(3)) {
    if (!(await waitFor(() => read(o, "S6Table", table), 30_000))) throw new Error("table not on the PER");
    const p = permissionPdaFromAccount(key);
    if (!(await rawJson(o, "getAccountInfo", [p.toBase58(), { encoding: "base64" }])).result?.value) (S.permissions ??= []).push(await per(o, [await ix.initPermission(kind, s, key)]));
  }
  const t = await read(o, "S6Table", table);
  S.permissions_created = t.permissions === 0x1ff;
  S.base_lamports_spent = (S.base_lamports_spent ?? 0) + before - (await base.getBalance(owner.publicKey));
  save(); console.log(JSON.stringify(S, null, 1));
}

// ---------- players ----------
export type World = { o: Obs; players: Obs[]; stranger: Obs; anon: Obs };
export async function world(): Promise<World> {
  const o = await observer("owner", owner);
  const players = await Promise.all([0, 1, 2, 3].map((s) => observer("player" + s, Keypair.generate()))); // in memory, zero SOL
  return { o, players, stranger: await observer("stranger", stranger), anon: await observer("no_auth", null) };
}
export async function seat(w: World) {
  await stop(w);
  for (let s = 0; s < 4; s++) await per(w.o, [await ix.setSeat(s, w.players[s].kp!.publicKey)]);
}
/** Let the table finish what it is doing, by hand if no crank is live. */
export async function stop(w: World) {
  await per(w.o, [await ix.setRun(0, 0, 0)]);
  const end = ms() + 60_000;
  while ((await read(w.o, "S6Hand", hand)).state !== STATE.WAITING) {
    if (ms() > end) throw new Error("table did not stop");
    await per(w.o, [await ix.advance()]).catch(() => {});
    await sleep(500);
  }
}

// ---------- deals ----------
export type Deal = {
  n: bigint; requestNo: bigint; entropy: Buffer[]; submitSigs: string[]; tSeeding: number; tRequest?: number; tDeal?: number; tAllIn?: number;
  hand?: any; own?: ({ cards: number[]; tag: Buffer } | null)[]; stuck?: number;
};
/** Play `count` deals. Clients only submit entropy; the crank does everything else. */
export async function deals(w: World, count: number, hold = 3, onDealt?: (d: Deal) => Promise<void>, onSeeding?: (d: Deal) => Promise<void>): Promise<Deal[]> {
  const out: Deal[] = []; let cur: Deal | undefined; const work: Promise<any>[] = [];
  const tap = await Tap.open(w.o); let seen = 0, last = { state: -1, n: 0n, r: 0n };
  tap.sub("accountSubscribe", [hand.toBase58(), { encoding: "base64", commitment: "processed" }]);
  await sleep(300);
  await per(w.o, [await ix.setRun(count, 0, hold)]);
  const end = ms() + count * 15_000 + 30_000; let done = false;
  while (ms() < end && !done) {
    while (seen < tap.messages.length) {
      const j = JSON.parse(tap.messages[seen++]); const v = j.params?.result?.value; if (!v) continue;
      const h = coder.accounts.decode("S6Hand", Buffer.from(v.data[0], "base64")), t = ms();
      const now = { state: h.state, n: BigInt(h.hand_number.toString()), r: BigInt(h.request_no.toString()) };
      if (now.state === last.state && now.n === last.n && now.r === last.r) continue;
      last = now;
      if (h.state === STATE.SEEDING && h.failed_deals === 0 && cur?.n !== now.n) {
        const d: Deal = { n: now.n, requestNo: 0n, entropy: [0, 1, 2, 3].map(() => randomBytes(32)), submitSigs: [], tSeeding: t }; cur = d; out.push(d);
        work.push(Promise.all(w.players.map(async (p, s) => { const x = await sign(p, [await ix.submit(p.kp!.publicKey, s, d.entropy[s])]); d.submitSigs[s] = x.sig; await submitWire(p, x.wire); })).then(() => onSeeding?.(d)));
      } else if (h.state === STATE.DEALING && cur) { cur.tRequest = t; cur.requestNo = now.r; }
      else if (h.state === STATE.DEALT && cur) {
        const d = cur; d.tDeal = t; d.hand = h;
        work.push(Promise.all(w.players.map(async (p, s) => {
          const c = await read(p, "S6Cards", cards[s]);
          return c && c.hand_number.toString() === d.n.toString() ? { cards: [...c.cards], tag: Buffer.from(c.tag) } : null;
        })).then(async (own) => { d.own = own; await onDealt?.(d); }));
      } else if (h.state === STATE.WAITING && out.length >= count) done = true;
    }
    await sleep(2);
  }
  await Promise.all(work); tap.close();
  return out;
}

// ---------- smoke: one deal, and what each observer can see of it ----------
const shape = (t: string) => { try { const j = JSON.parse(t); if (j.error) return "error: " + JSON.stringify(j.error).slice(0, 70); const r = j.result;
  if (r === null || r?.value === null) return "null"; if (Array.isArray(r)) return `list ${r.length}`;
  if (r?.transaction) return `tx ix=${r.transaction.message?.instructions?.length} keys=${r.transaction.message?.accountKeys?.length} logs=${r.meta?.logMessages?.length} inner=${r.meta?.innerInstructions?.length} cu=${r.meta?.computeUnitsConsumed}`; return `${t.length} bytes`; } catch { return t.slice(0, 60); } };

async function smoke() {
  const w = await world(); await seat(w);
  const tapP = await Tap.open(w.players[0]); tapP.sub("logsSubscribe", [{ mentions: [hand.toBase58()] }, { commitment: "processed" }]);
  await sleep(300);
  const s0 = (await rawJson(w.o, "getSlot", [])).result, t0 = ms(); await sleep(2000);
  const slotMs = (ms() - t0) / ((await rawJson(w.o, "getSlot", [])).result - s0);
  const c = await startCrank(w.o, Math.round(250 / slotMs), 0); log("slot ms", slotMs, "crank", c.sig);
  const [d] = await deals(w, 1);
  const h = d.hand;
  log("deal", h ? { seats: h.dealt_in, byCrank: h.request_by_crank, slots: h.deal_slot - h.request_slot, secs: h.deal_unix - h.request_unix, clientMs: d.tDeal! - d.tRequest!, own: d.own!.map((x) => !!x) } : "none", JSON.stringify(await read(w.o, "S6House", house).then((x) => ({ ...x, ring: 0, note: 0, table: 0 }))));
  log("logsSubscribe messages to a seated player:", tapP.messages.length, Object.values(tapP.acks));
  const all = [...w.players.slice(0, 2), w.o, w.stranger, w.anon];
  const cfg = { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" };
  for (const o of all) {
    log(o.name, "submit(p0)", shape(await raw(o, "getTransaction", [d.submitSigs[0], cfg])));
    for (const [n, k] of [["hand", hand], ["table", table], ["cards0", cards[0]], ["entropy0", entropy[0]], ["deck", deck]] as const) log("  sigs", n, shape(await raw(o, "getSignaturesForAddress", [k.toBase58(), { limit: 20 }])));
    const slot = Number(h?.deal_slot ?? 0); log("  block", shape(await raw(o, "getBlock", [slot, { ...cfg, transactionDetails: "full" }])));
  }
  const sigs = (await rawJson(w.players[0], "getSignaturesForAddress", [hand.toBase58(), { limit: 30 }])).result ?? [];
  for (const x of sigs.slice(0, 6)) for (const o of all) log("   tx", x.slot, o.name, shape(await raw(o, "getTransaction", [x.signature, cfg])));
}

// ---------- S6: full deal run ----------
const FULL = Number(process.argv[3] ?? 0); // a smaller count is labelled as a trial
async function slotMs(o: Obs) {
  const a = (await rawJson(o, "getSlot", [])).result, t = ms(); await sleep(10_000);
  return (ms() - t) / ((await rawJson(o, "getSlot", [])).result - a);
}
async function deal() {
  const count = FULL || 50, w = await world(); await seat(w);
  const slot = await slotMs(w.o), c = await startCrank(w.o, Math.round(250 / slot), 0);
  const ds = await deals(w, count, 2), h = await read(w.o, "S6House", house);
  const got = ds.filter((d) => d.hand), by = got.map((d) => ({ slots: Number(d.hand.deal_slot) - Number(d.hand.request_slot), client: d.tDeal! - d.tRequest!, clock: Number(d.hand.deal_unix) - Number(d.hand.request_unix) }));
  const est = by.map((x) => Math.round(x.slots * slot)), cards20 = (x: number[]) => x.every((v) => v !== 0 && Math.abs(v) <= 5);
  const distinct = got.filter((d) => { const all = d.own!.flatMap((x) => x?.cards ?? []); return d.own!.every((x) => x && cards20(x.cards)) && [1, 2, 3, 4, 5].every((v) => all.filter((y) => y === v).length <= 2 && all.filter((y) => y === -v).length <= 2); }).length;
  const within = got.filter((d, i) => Math.max(est[i], by[i].client) <= 2000 && d.hand.failed_deals === 0).length;
  record(count === 50 ? "s6_deals_full" : "s6_deals_trial", {
    hands_asked: count, hands_started: h.hands, dealt: got.length, dealt_within_2s_of_first_request: within, four_seat_deals: got.filter((d) => d.hand.dealt_in === 15).length,
    requested_by_crank: got.filter((d) => d.hand.request_by_crank).length, stuck: h.stuck, abandoned: h.abandoned, too_few: h.too_few,
    every_player_read_two_own_cards_consistent_with_one_deck: distinct, distinct_commitments: new Set(got.map((d) => Buffer.from(d.hand.commitment).toString("hex"))).size,
    latency_slots: summary(by.map((x) => x.slots)), latency_ms_from_slots: summary(est), latency_ms_seen_by_client: summary(by.map((x) => x.client)), latency_program_clock_s: summary(by.map((x) => x.clock)),
    slot_ms: Number(slot.toFixed(2)), crank_interval_slots: Math.round(250 / slot), crank_cu_limit: CU_LIMIT, schedule_signature: c.sig,
    callback_compute_and_size: "redacted on the PER for every observer; not measured",
    result: count === 50 ? (got.length === 50 && within === 50 ? "PASS on landing; compute not measurable" : "FAIL") : "trial",
  });
}

// ---------- S6: privacy over RPC ----------
async function privacy() {
  const count = FULL || 5, w = await world(); await seat(w); await startCrank(w.o, 25, 0);
  const obs = [w.players[0], w.players[1], w.o, w.stranger, w.anon], known = randomBytes(32), N = new Needles(), allowed = new Map<string, Set<string>>();
  const leaks: Record<string, number> = {}, expected: Record<string, number> = {}, responses: Record<string, number> = {}, control: Record<string, number> = {};
  const secretKeys = [deck, ...cards, ...entropy].map((k) => k.toBase58()); let privateAccountsReturned = 0;
  const held: { o: string; how: string; t: string }[] = []; // kept in memory until every secret of the run is known
  const ask = async (o: Obs, how: string, method: string, params: any[]) => { const t = await raw(o, method, params); held.push({ o: o.name, how, t }); return t; };
  const cfg = (encoding: string) => ({ encoding, maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  const taps = await Promise.all(obs.map((o) => Tap.open(o)));
  for (const t of taps) {
    for (const k of [...secretKeys, hand.toBase58(), house.toBase58()]) { t.sub("accountSubscribe", [k, { encoding: "base64", commitment: "processed" }]); t.sub("logsSubscribe", [{ mentions: [k] }, { commitment: "processed" }]); }
    for (const c of ["processed", "confirmed"]) t.sub("programSubscribe", [PROGRAM.toBase58(), { encoding: "base64", commitment: c }]);
    t.sub("logsSubscribe", ["all", { commitment: "processed" }]); t.sub("blockSubscribe", ["all", { commitment: "confirmed", encoding: "json", transactionDetails: "full", maxSupportedTransactionVersion: 0 }]);
  }
  const reads = async (phase: string) => Promise.all(obs.map(async (o) => {
    await Promise.all([...secretKeys.map((k) => ask(o, "getAccountInfo " + phase, "getAccountInfo", [k, { encoding: "base64", commitment: "processed" }])),
      ask(o, "getMultipleAccounts " + phase, "getMultipleAccounts", [secretKeys, { encoding: "base64", commitment: "processed" }]),
      ask(o, "getProgramAccounts " + phase, "getProgramAccounts", [PROGRAM.toBase58(), { encoding: "base64", commitment: "processed" }])]);
  }));
  const sigs = new Set<string>(); let on = true;
  const harvest = Promise.all(obs.map(async (o) => { while (on) { for (const k of [hand, table, house, deck, ...cards, ...entropy, PROGRAM, QUEUE, VRF_ID, w.players[0].kp!.publicKey, ...state.cranks.map((x) => new PublicKey(x))]) { const t = await ask(o, "getSignaturesForAddress", "getSignaturesForAddress", [k.toBase58(), { limit: 200 }]); try { for (const x of JSON.parse(t).result ?? []) sigs.add(x.signature); } catch {} } await sleep(100); } }));
  await reads("before");
  const simulate = async (o: Obs, name: string, ixs: any[], asked = [0, 2, 4, 6, 8].map((i) => [...secretKeys, house.toBase58()].slice(i, i + 2))) => { // unsigned: any account may be named as the signer
    const tx = new Transaction().add(...ixs); tx.feePayer = (o.kp ?? stranger).publicKey; tx.recentBlockhash = "11111111111111111111111111111111";
    await Promise.all(asked.map((addresses) => ask(o, "simulate " + name, "simulateTransaction", [tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"), { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, innerInstructions: true, commitment: "processed", accounts: { encoding: "base64", addresses } }])));
  };
  const blocks = new Set<number>();
  const ds = await deals(w, count, 8, async (d) => {
    d.own!.forEach((c, s) => { if (c) { const b = Buffer.concat([Buffer.from(c.cards.map((x) => x & 255)), c.tag]); N.add(`cards${s}#${d.n}`, b); N.add(`tag${s}#${d.n}`, c.tag); allowed.set(`cards${s}#${d.n}`, new Set(["player" + s])); allowed.set(`tag${s}#${d.n}`, new Set(["player" + s])); } });
    blocks.add(Number(d.hand.request_slot)); blocks.add(Number(d.hand.deal_slot));
    await reads("after the deal");
    const filt = d.own!.flatMap((c, s) => c ? [{ offset: 43, bytes: bs58.encode(c.tag) }] : []);
    for (const o of obs) for (const f of filt) await ask(o, "getProgramAccounts filtered by the true bytes", "getProgramAccounts", [PROGRAM.toBase58(), { encoding: "base64", filters: [{ memcmp: f }] }]);
    for (const o of obs) { const me = (o.kp ?? stranger).publicKey; await simulate(o, "public control", [await ix.note(me, known)], [[house.toBase58()]]); await simulate(o, "public write asking for private accounts", [await ix.note(me, known)]); await simulate(o, "probe of another seat", [await ix.probe(me, cards[2], 43, d.own![2]!.tag)]); await simulate(o, "set_seat with a forged authority", [await ix.setSeat(2, me)]); await simulate(o, "advance", [await ix.advance()]); }
  }, async (d) => {
    d.entropy.forEach((e, s) => N.add(`entropy${s}#${d.n}`, e));
    for (const s of d.submitSigs) sigs.add(s);
    await reads("during the deal");
  });
  await sleep(1500); await reads("after the hand");
  // Positive control, with a public account and the same search.
  N.add("control", known);
  const note = await per(w.players[0], [await ix.note(w.players[0].kp!.publicKey, known)]); sigs.add(note); await sleep(1000);
  for (const o of obs) { await ask(o, "getAccountInfo public", "getAccountInfo", [house.toBase58(), { encoding: "base64" }]); await ask(o, "getProgramAccounts public", "getProgramAccounts", [PROGRAM.toBase58(), { encoding: "base64" }]); }
  on = false; await harvest;
  let blank = 0, readable = 0; const callback = createHash("sha256").update("global:s6_deal_callback").digest().subarray(0, 8); let callbackReadable = 0;
  for (const o of obs) {
    for (const sig of sigs) for (const enc of ["json", "base64", "jsonParsed"]) { const t = await ask(o, "getTransaction", "getTransaction", [sig, cfg(enc)]); if (enc === "json") { const m = JSON.parse(t).result?.transaction?.message; if (!m?.accountKeys?.length) blank++; else { readable++; if (m.instructions.some((i: any) => Buffer.from(bs58.decode(i.data)).subarray(0, 8).equals(callback))) callbackReadable++; } } }
    for (const b of blocks) await ask(o, "getBlock", "getBlock", [b, { ...cfg("base64"), transactionDetails: "full" }]);
  }
  taps.forEach((t, i) => { for (const x of t.messages) { let how = "subscription"; try { how += " " + (JSON.parse(x).method ?? "ack"); } catch {} held.push({ o: obs[i].name, how, t: x }); } t.close(); });
  const isOwn = (name: string, o: string) => allowed.get(name)?.has(o);
  for (const r of held) {
    const key = `${r.o} | ${r.how}`; responses[r.how] = (responses[r.how] ?? 0) + 1;
    for (const f of N.scan(r.t)) { if (f === "control") control[key] = (control[key] ?? 0) + 1; else if (isOwn(f, r.o)) expected[key] = (expected[key] ?? 0) + 1; else leaks[key + " | " + f.replace(/#.*/, "")] = (leaks[key + " | " + f.replace(/#.*/, "")] ?? 0) + 1; }
    const p = r.o.startsWith("player") ? cards[Number(r.o.slice(6))].toBase58() : "";
    if (/getProgramAccounts|programNotification/.test(r.how)) for (const k of secretKeys) if (k !== p && r.t.includes(k)) privateAccountsReturned++;
  }
  // Every direct read of a private account must be null, except a player's own cards.
  const priv = { null: 0, own_cards: 0, unexpected: 0 };
  for (const x of held) if (/^getMultipleAccounts/.test(x.how)) (JSON.parse(x.t).result?.value ?? []).forEach((v: any, i: number) => { if (v === null) priv.null++; else if (x.o.startsWith("player") && secretKeys[i] === cards[Number(x.o.slice(6))].toBase58()) priv.own_cards++; else priv.unexpected++; });
  // What each simulation came back as, so an errored request cannot pass for a private one.
  const sims: Record<string, number> = {};
  for (const x of held) if (x.how.startsWith("simulate")) { const j = JSON.parse(x.t), v = j.result?.value; const k = `${x.how} | ` + (j.error ? "refused: " + (j.error.message ?? String(j.error)).slice(0, 40) : v?.logs?.length ? "shown" : "blank"); sims[k] = (sims[k] ?? 0) + 1; }
  const controlOk = ["stranger", "no_auth"].every((o) => ["getTransaction", "getAccountInfo public", "getProgramAccounts public", "subscription accountNotification", "simulate public control"].every((h) => control[`${o} | ${h}`]));
  const positive = N.size > 1 && ds.every((d) => d.own!.every(Boolean)) && Object.keys(expected).length > 0;
  record("s6_privacy", {
    deals: ds.length, observers: obs.map((o) => o.name), secrets_searched: N.size - 1, raw_responses_searched: held.length, responses_by_method: responses,
    transactions_fetched: sigs.size, transaction_reads_blank: blank, transaction_reads_readable: readable, callback_readable_by_anyone: callbackReadable,
    leaks, other_seats_private_accounts_listed_in_scans: privateAccountsReturned, own_cards_seen_by_their_player_as_intended: expected,
    positive_control: { found: control, stranger_and_no_auth_both_found_it: controlOk, signature: note },
    encodings_searched: ["base58", "base64 (and zstd)", "hex", "number arrays"], deck_bytes: "not searched as bytes: the client cannot learn the deck", private_account_reads: priv, simulations: sims,
    result: !Object.keys(leaks).length && !privateAccountsReturned && !priv.unexpected && priv.null > 0 && controlOk && positive ? "PASS" : "FAIL",
  });
}

// ---------- S7 ----------
async function captures(w: World, count: number, intervalMs: number, slot: number) {
  const interval = Math.max(1, Math.round(intervalMs / slot)), c = await startCrank(w.o, interval, 0), recs = new Map<number, any>();
  await per(w.o, [await ix.setRun(0, count, 0)]);
  const s0 = (await rawJson(w.o, "getSlot", [])).result, t0 = ms(), end = t0 + count * 12_000 + 30_000; let h: any;
  while (ms() < end) {
    h = await read(w.o, "S6House", house).catch(() => null) ?? h;
    for (const r of h?.ring ?? []) if (Number(r.target) > 0) recs.set(Number(r.target), { off: Number(r.publish_time) - Number(r.target), clock: Number(r.clock) - Number(r.target), calls: r.calls, due: r.calls_due, lag: r.max_lag, outcome: r.outcome, crank: r.by_crank });
    if (h && h.captured + h.missed >= count) break; await sleep(1000);
  }
  const secs = (ms() - t0) / 1000, ran = (await crankInfo(w.o, c.crank)), v = [...recs.values()]; await cancelAll(w.o);
  const lag = h.lag_counts.map(Number), sum = lag.reduce((a: number, b: number) => a + b, 0), tally = (f: (r: any) => any) => v.reduce((a, r) => { const k = String(f(r)); a[k] = (a[k] ?? 0) + 1; return a; }, {} as Record<string, number>);
  return {
    asked: count, captured_in_window: h.captured, missed: h.missed, records_kept: v.length, captured_by_our_crank: v.filter((r) => r.outcome === 1 && r.crank).length,
    target_interval_ms: intervalMs, interval_slots: interval, slot_ms: Number(slot.toFixed(2)), actual_slot_ms: Number((secs * 1000 / ((await rawJson(w.o, "getSlot", [])).result - s0)).toFixed(2)),
    publish_minus_target_s: tally((r) => r.off), program_clock_minus_target_when_resolved_s: tally((r) => r.clock), outcomes: tally((r) => r.outcome),
    crank_calls_per_capture: summary(v.map((r) => r.calls)), crank_calls_from_target_to_capture: summary(v.map((r) => r.due)), crank_calls_total: Number(h.crank_calls), other_calls: Number(h.calls) - Number(h.crank_calls), crank_executed: ran?.executed,
    program_clock_minus_feed_s: { below_0: lag[0], "0": lag[1], "1": lag[2], "2": lag[3], "3_or_more": lag[4], unreadable: lag[5], share_at_2_or_more: sum ? Number(((lag[3] + lag[4]) / sum).toFixed(4)) : null }, max_lag_s: Math.max(...v.map((r) => r.lag)),
    seconds: Math.round(secs), schedule_signature: c.sig,
  };
}
async function capture() {
  const w = await world(); await stop(w); const slot = await slotMs(w.o), count = Number(process.argv[3]), every = Number(process.argv[4]);
  const r = await captures(w, count, every, slot);
  record(count >= 100 ? "s7_captures_full" : "s7_captures_trial", { ...r, result: count >= 100 ? (r.captured_in_window === count && r.captured_by_our_crank === r.records_kept && r.records_kept === count ? "PASS" : "FAIL") : "trial" });
}
async function crank() {
  const w = await world(); await stop(w); const out: any = {}, O = w.o;
  const a = await startCrank(O, 25, 0); await sleep(5000); const i1 = await crankInfo(O, a.crank); await sleep(5000); const i2 = await crankInfo(O, a.crank);
  out.remaining_zero = { stored_as_max_u64: i1?.remaining === 18446744073709551615n, executed_after_5s: i1?.executed, executed_after_10s: i2?.executed, still_infinite: i2?.remaining === 18446744073709551615n };
  const b = await startCrank(O, 25, 0).then((x) => x, (e) => errMsg(e)); out.second_crank_while_first_lives = typeof b === "string" ? b.replace(/[1-9A-HJ-NP-Za-km-z]{60,}/, "<sig>") : "accepted"; await sleep(2000);
  if (typeof b !== "string") { const f = (await crankInfo(O, a.crank))?.executed; await sleep(2000); out.both_run = { first: ((await crankInfo(O, a.crank))?.executed ?? 0) > (f ?? 0), second: ((await crankInfo(O, b.crank))?.executed ?? 0) > 0 }; }
  const lam = async () => (await rawJson(O, "getAccountInfo", [table.toBase58(), { encoding: "base64" }])).result.value.lamports; const l0 = await lam();
  const left = await cancelAll(O), l1 = await lam(); const c0 = Number((await read(O, "S6House", house)).calls); await sleep(4000); const c1 = Number((await read(O, "S6House", house)).calls);
  out.cancel = { cranks_left: left, calls_in_4s_after: c1 - c0, rent_returned_to_table_lamports: l1 - l0 };
  const f = await startCrank(O, 25, 8); await sleep(6000); const fi = await crankInfo(O, f.crank); out.finite_crank_of_8 = fi ? { executed: fi.executed, remaining: String(fi.remaining), account_left: true } : { account_left: false };
  const r = await startCrank(O, 25, 0).then((x) => x, (e) => errMsg(e)); await sleep(3000); out.replacement_after_it_ended = typeof r === "string" ? r : ((await crankInfo(O, r.crank))?.executed ?? 0) > 0 ? "runs" : "did not run";
  record("s7_crank_lifecycle", out);
}

const steps: Record<string, () => Promise<void>> = { setup, smoke, deal, privacy, capture, crank, cleanup: async () => {} };

async function main() {
  const ver = (await rawJson({ url: TEE_URL } as Obs, "getVersion", [])).result;
  if (ver?.core !== "2.1.2") throw new Error("PER is not core 2.1.2: " + JSON.stringify(ver));
  await verifyTeeRpcIntegrity(TEE_URL);
  ev.per_version = ver; ev.tee_attestation = "verified"; log("attestation verified, core", ver.core);
  if (!steps[step]) throw new Error("unknown step");
  let failed: any;
  try { await steps[step](); } catch (e) { failed = e; }
  const o = await observer("owner", owner);
  if (await cancelAll(o)) process.exitCode = 2;
  if (failed) throw failed;
}
if (process.argv[1]?.endsWith("s6-s7.ts")) main().then(() => process.exit()).catch((e) => { console.error("FAILED", errMsg(e)); process.exit(1); });
