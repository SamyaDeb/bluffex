// Phase 9 privacy suite (doc 08, doc 14). On the house table (PRIVACY_TABLE): players A and B (test wallets)
// and two bots run by the real bot processes. Every observer below tries every read path
// against every private account at each stage of a hand, three hands, plus the
// scheduled-instruction attack through Hydra and the Magic task scheduler, and the base
// layer. Usage: tsx privacy.ts [rounds=3]; PRIVACY_TABLE=<id> for a table other than 30 (the house table since PtM D).
// Cash Out (Play the Market D): in the measured hand A locks (TURN at showdown, FLOP in the
// round A folds on the flop) and B holds; the public Hand is checked for what it shows of it.
//
// Rules of this file:
// - Cards, salts, entropy, sealed bytes, keys, tokens and private balances stay in this
//   process's memory. Evidence gets results (nothing / readable / error / oracle /
//   metadata), counts, sizes and signatures. Never the data.
// - An RPC error, a timeout or an empty answer is "not tested", never "private". A path
//   whose positive control fails (the owner, or a public account, through the same path, in
//   the same stage) is "not tested" there, and the run fails.
// - The bots must be running (services/relayer, BOT_TABLE=30, seats 2 and 3), with a crank
//   backup. Base fees and rent come from the privacy-payer test wallet only.
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { Attacker, bytesAre, type Guess } from "./attack.ts";
import {
  appendRun, asSession, HAS_SEASON, seasonKey, ataKey, base, custody, decode, deployer, DIR, errMsg, gameError, has, type Hand, isNobody, keypairSigner, ledgerKey, load, loadFile, log, mintKey, ms, nextNonce, NOBODY, observer, openTables, type OpenedHand, type Per,
  Player, PROGRAM_ID, QUEUE, randomBytes, readTable, recoverChoices, lockCommitment, ROOT, SealKey, session as sessionKeys, sessionTokenKey, sleep, STATE, STATE_NAMES, type Table, TableInstructions, TableKeys, TEE_VALIDATOR, ticketKey, USDC, waitFor, withdrawalKey,
} from "./lib.ts";

const ROUNDS = Number(process.argv[2] ?? 3);
const TABLE = BigInt(process.env.PRIVACY_TABLE ?? "30"), t = new TableKeys(TABLE), ix = new TableInstructions(t, QUEUE);
const payer = load("privacy-payer");
const onPay = (ixs: Parameters<typeof base.send>[0], signers: Keypair[] = []) => base.send(ixs, [payer, ...signers].map(keypairSigner));
const ZERO = PublicKey.default;
const b58 = (k: PublicKey) => k.toBase58();
const h16 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex").slice(0, 16);
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const bs58 = {
  encode(b: Uint8Array): string {
    let n = BigInt("0x" + (Buffer.from(b).toString("hex") || "0")), out = "";
    while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
    for (const x of b) { if (x !== 0) break; out = "1" + out; }
    return out;
  },
};
/** Anchor's account discriminator. */
const accountDisc = (name: string) => createHash("sha256").update(`account:${name}`).digest().subarray(0, 8);
let prevSealedA: Uint8Array | null = null, creditSig: string | undefined;

// ---------- results ----------
type Res = "nothing" | "readable" | "error" | "oracle" | "metadata";
type Expect = "member" | "outsider" | "public";
const CODE: Record<Res, string> = { nothing: "N", readable: "R", error: "E", oracle: "O", metadata: "M" };
/** matrix[observer][account][path][stage] = counts like "N3" or "N2 E1". */
const matrix: Record<string, Record<string, Record<string, Record<string, Record<string, number>>>>> = {};
const totals = { passed: 0, controls_passed: 0, oracle: 0, metadata: 0, not_tested: 0, leaked: 0, control_failed: 0 };
const leaks: any[] = [], controlFailures: any[] = [], notes: string[] = [];
const ev: any = { kind: process.env.SKIP_EVICT ? "shake-down run" : "full run", program_id: b58(PROGRAM_ID), table: TABLE.toString(), rounds: [], observers: {}, accounts: {}, paths: {} };
let stage = "setup", round = 0;

function record(obs: string, account: string, path: string, res: Res, expect: Expect, st = stage) {
  const cell = (((matrix[obs] ??= {})[account] ??= {})[path] ??= {})[st] ??= {};
  cell[CODE[res]] = (cell[CODE[res]] ?? 0) + 1;
  if (res === "error") totals.not_tested++;
  else if (res === "oracle") totals.oracle++;
  else if (res === "metadata") totals.metadata++;
  else if (expect === "member") res === "readable" ? totals.controls_passed++ : (totals.control_failed++, controlFailures.push({ round, stage: st, obs, account, path, res }));
  else if (expect === "public") res === "readable" ? totals.passed++ : totals.not_tested++;
  else if (res === "readable") (totals.leaked++, leaks.push({ round, stage: st, obs, account, path }));
  else totals.passed++;
}

// ---------- rate limit ----------
// devnet-tee answers 429 to bursts, and the bots, the crank backup and the web app share
// this machine's address. Observer reads go through one gate; the players' own play does not.
let inflight = 0, nextAt = 0;
const GAP_MS = Number(process.env.PRIVACY_GAP_MS ?? 70), MAX_INFLIGHT = 4;
async function gate<T>(f: () => Promise<T>): Promise<T> {
  while (inflight >= MAX_INFLIGHT) await sleep(5);
  inflight++;
  const wait = Math.max(0, nextAt - Date.now());
  nextAt = Date.now() + wait + GAP_MS;
  try {
    if (wait) await sleep(wait);
    return await f();
  } finally {
    inflight--;
  }
}
function throttled(per: Per): Per {
  const call = per.call.bind(per);
  (per as any).call = (method: string, params: unknown[] = []) => gate(() => call(method, params));
  return per;
}
/** Observers that run every path at every stage; the others run the full set once. */
const KEY = new Set(["anon", "stranger", "spectator", "A_session", "B_session", "bot1_session"]);

// ---------- identities ----------
interface Obs { name: string; key: Keypair | null; per: Per; note: string }
const obsList: Obs[] = [];
async function addObs(name: string, key: Keypair | null, note: string): Promise<Obs> {
  const o = { name, key, per: throttled(await observer(key)), note };
  obsList.push(o);
  ev.observers[name] = note;
  return o;
}
const keyFile = (p: string) => loadFile(p);
const bot = (n: string) => ({ wallet: keyFile(`${DIR}/bots/${n}/wallet.json`), session: keyFile(`${DIR}/bots/${n}/session.json`) });
const bot1 = bot("bot-1"), bot2 = bot("bot-2");

interface Human { name: "A" | "B"; wallet: Keypair; session: Keypair; seal: SealKey; W: Per; X: Per; player: Player; seat: number; opened?: OpenedHand; entropy?: Uint8Array; sealed?: Uint8Array; sigs: Record<string, string> }
const humans: Human[] = [];

async function newSession(h: Human, seated: boolean): Promise<Keypair> {
  const s = Keypair.generate(), w = h.wallet.publicKey;
  await onPay([sessionKeys.create(w, s.publicKey, payer.publicKey, Math.floor(Date.now() / 1000) + 3 * 3600)], [h.wallet, s]);
  await waitFor(() => h.W.account(sessionTokenKey(s.publicKey, w)), 30_000, 100);
  await h.W.send([custody.setSessionViewer(w, s.publicKey, seated ? { keys: t, seat: h.seat } : null)]);
  return s;
}
async function useSession(h: Human, s: Keypair) {
  h.session = s;
  h.X = await observer(s);
  h.player = new Player(h.X, h.wallet.publicKey, TABLE, QUEUE, h.seal);
}

// ---------- private accounts and who may read them ----------
interface Acct { label: string; key: PublicKey; kind: "cards" | "entropy" | "ledger" | "ticket" | "withdrawal"; wallet?: PublicKey; seat?: number }
let accts: Acct[] = [];
let tableNow: Table | null = null, handNow: Hand | null = null;
const ledgerSession = new Map<string, string>();
const tablePublic = () => [t.table, t.hand];

function expectFor(o: Obs, a: Acct): Expect {
  if (a.kind === "ticket" || a.kind === "withdrawal") return "public"; // no permission by design (doc 03, custody)
  if (!o.key) return "outsider";
  const me = b58(o.key.publicKey);
  if (a.kind === "entropy") return "outsider"; // the program only
  if (a.kind === "cards") {
    const s = tableNow!.seats[a.seat!];
    return !isNobody(s.wallet) && (b58(s.wallet) === me || (!isNobody(s.session) && b58(s.session) === me)) ? "member" : "outsider";
  }
  return b58(a.wallet!) === me || ledgerSession.get(b58(a.wallet!)) === me ? "member" : "outsider";
}
function baseAccts(): Acct[] {
  const l = (label: string, w: PublicKey): Acct => ({ label, key: ledgerKey(w), kind: "ledger", wallet: w });
  return [
    ...[0, 1, 2, 3].map((s): Acct => ({ label: `cards:s${s}`, key: t.cards[s], kind: "cards", seat: s })),
    ...[0, 1, 2, 3].map((s): Acct => ({ label: `entropy:s${s}`, key: t.entropy[s], kind: "entropy", seat: s })),
    l("ledger:A", humans[0].wallet.publicKey), l("ledger:B", humans[1].wallet.publicKey), l("ledger:bot-1", bot1.wallet.publicKey), l("ledger:bot-2", bot2.wallet.publicKey),
  ];
}

// ---------- small helpers ----------
async function pool<T>(items: T[], n: number, f: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await f(items[i++]); }));
}
const tryCall = async <T,>(f: () => Promise<T>): Promise<T | "error"> => { try { return await f(); } catch { return "error"; } };
/** Every encoding a secret could appear in, for searching text in memory. */
function encodings(b: Uint8Array): string[] {
  const x = Buffer.from(b);
  return [x.toString("hex"), x.toString("base64"), bs58.encode(x), x.toString("base64").replace(/=+$/, "")].filter((s) => s.length >= 12);
}
function secrets(): string[] {
  const out: string[] = [];
  for (const h of humans) {
    if (h.opened) out.push(...encodings(Buffer.concat([Buffer.from(Int8Array.from(h.opened.cards).buffer), h.opened.salt])), ...encodings(h.opened.salt));
    if (h.entropy) out.push(...encodings(h.entropy));
    if (h.sealed) out.push(...encodings(h.sealed));
    out.push(...encodings(h.session.secretKey.slice(0, 32)), ...encodings(h.seal.exportSecret()));
  }
  return out;
}
function secretBytes(): Buffer[] {
  const out: Buffer[] = [];
  for (const h of humans) {
    if (h.opened) out.push(Buffer.concat([Buffer.from(Int8Array.from(h.opened.cards).buffer), h.opened.salt]), Buffer.from(h.opened.salt));
    if (h.entropy) out.push(Buffer.from(h.entropy));
    if (h.sealed && !h.sealed.every((x) => x === 0)) out.push(Buffer.from(h.sealed));
  }
  return out;
}
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58decode(str: string): Buffer | null {
  let n = 0n;
  for (const c of str) { const i = B58.indexOf(c); if (i < 0) return null; n = n * 58n + BigInt(i); }
  let hex = n.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  const lead = str.match(/^1*/)![0].length;
  return Buffer.concat([Buffer.alloc(lead), n ? Buffer.from(hex, "hex") : Buffer.alloc(0)]);
}
/** Every byte string inside an answer: base64 and base58 values decoded, and the text. */
function blobs(v: unknown, out: Buffer[] = []): Buffer[] {
  if (typeof v === "string") {
    out.push(Buffer.from(v));
    if (v.length >= 16 && /^[A-Za-z0-9+/]+={0,2}$/.test(v)) out.push(Buffer.from(v, "base64"));
    if (v.length >= 16 && /^[1-9A-HJ-NP-Za-km-z]+$/.test(v)) { const d = b58decode(v); if (d) out.push(d); }
  } else if (Array.isArray(v)) v.forEach((x) => blobs(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => blobs(x, out));
  return out;
}
/** A known secret, in any encoding, anywhere in the answer. */
function holdsSecret(answer: string | unknown): boolean {
  const text = typeof answer === "string" ? answer : JSON.stringify(answer);
  if (secrets().some((s) => text.includes(s))) return true;
  const parsed = typeof answer === "string" ? (() => { try { return JSON.parse(answer); } catch { return answer; } })() : answer;
  const all = blobs(parsed), keys = secretBytes();
  return all.some((b) => keys.some((k) => b.includes(k)));
}

// ---------- the core and full read matrices ----------
const PUBLIC_CONTROL = "table";
const DEEP = /^(seeding|betting:preflop|betting:river|reveal:none|settled|after|deposit|withdrawal|seat|between)/;
async function readsQuick(label: string) {
  await pool(obsList.filter((o) => KEY.has(o.name)), 8, async (o) => {
    const keys = [...accts.map((a) => a.key), t.table];
    const r = await tryCall(() => o.per.call("getMultipleAccounts", [keys.map(b58), { encoding: "base64", commitment: "processed" }]));
    const ok = r !== "error" && r.value[keys.length - 1] !== null;
    accts.forEach((a, i) => record(o.name, a.label, "getMultipleAccounts", !ok ? "error" : r.value[i] === null ? "nothing" : "readable", expectFor(o, a), label));
  });
}
async function readsCore(label: string) {
  await refresh();
  const deep = DEEP.test(label);
  await pool(obsList, 8, async (o) => {
    // getMultipleAccounts: the table must come back in the same call.
    const keys = [...accts.map((a) => a.key), t.table];
    const r = await tryCall(() => o.per.call("getMultipleAccounts", [keys.map(b58), { encoding: "base64", commitment: "processed" }]));
    const ok = r !== "error" && r.value[keys.length - 1] !== null;
    accts.forEach((a, i) => record(o.name, a.label, "getMultipleAccounts", !ok ? "error" : r.value[i] === null ? "nothing" : "readable", expectFor(o, a), label));
    if (!KEY.has(o.name) || !deep) return;
    const c = await tryCall(() => o.per.call("getAccountInfo", [b58(t.table), { encoding: "base64", commitment: "processed" }]));
    const cok = c !== "error" && c.value !== null;
    for (const a of accts) {
      const v = cok ? await tryCall(() => o.per.call("getAccountInfo", [b58(a.key), { encoding: "base64", commitment: "processed" }])) : "error";
      record(o.name, a.label, "getAccountInfo", v === "error" ? "error" : v.value === null ? "nothing" : "readable", expectFor(o, a), label);
    }
  });
}
/** null value: nothing; any value: readable. The public table through the same call proves
 *  the path works for this observer at this moment. */
async function gai(o: Obs, key: PublicKey, opts: object): Promise<Res> {
  const [c, r] = await Promise.all([tryCall(() => o.per.call("getAccountInfo", [b58(t.table), opts])), tryCall(() => o.per.call("getAccountInfo", [b58(key), opts]))]);
  if (c === "error" || r === "error" || c.value === null) return "error";
  return r.value === null ? "nothing" : "readable";
}
const GAI_VARIANTS: [string, object][] = [
  ["getAccountInfo base64 confirmed", { encoding: "base64", commitment: "confirmed" }],
  ["getAccountInfo base64 finalized", { encoding: "base64", commitment: "finalized" }],
  ["getAccountInfo jsonParsed", { encoding: "jsonParsed", commitment: "processed" }],
  ["getAccountInfo base64+zstd", { encoding: "base64+zstd", commitment: "processed" }],
  ["getAccountInfo dataSlice 0..8", { encoding: "base64", commitment: "processed", dataSlice: { offset: 0, length: 8 } }],
  ["getAccountInfo dataSlice sealed", { encoding: "base64", commitment: "processed", dataSlice: { offset: 81, length: 32 } }],
];
async function readsFull(label: string, who: Obs[]) {
  await refresh();
  await pool(who, 3, async (o) => {
    for (const [path, opts] of GAI_VARIANTS) await pool(accts, 4, async (a) => record(o.name, a.label, path, await gai(o, a.key, opts), expectFor(o, a), label));
    // getBalance: lamports are metadata, not contents; the table's balance is the control.
    const c = await tryCall(() => o.per.call("getBalance", [b58(t.table)]));
    await pool(accts, 4, async (a) => {
      const r = await tryCall(() => o.per.call("getBalance", [b58(a.key)]));
      const e = expectFor(o, a);
      record(o.name, a.label, "getBalance", c === "error" || r === "error" || !(c.value > 0) ? "error" : r.value > 0 ? (e === "outsider" ? "metadata" : "readable") : "nothing", e === "outsider" ? "outsider" : e, label);
    });
    // getProgramAccounts: which private accounts come back, with data.
    // Each filter is asked only about the accounts it could match. The control is a public
    // account through the same filter: the table (by its size, or unfiltered) or the hand
    // (by the table field, which Hand has at the same offset).
    const tableLen = (await tryCall(() => o.per.account(t.table))) as any;
    for (const [path, filters, kinds, controlFilters, controlKey] of [
      ["getProgramAccounts", [], ["cards", "entropy", "ledger", "ticket", "withdrawal"], [], t.table],
      ["getProgramAccounts dataSize cards", [{ dataSize: 113 }], ["cards"], [{ dataSize: tableLen?.data?.length ?? 0 }], t.table],
      ["getProgramAccounts dataSize entropy", [{ dataSize: 81 }], ["entropy"], [{ dataSize: tableLen?.data?.length ?? 0 }], t.table],
      ["getProgramAccounts table filter", [{ memcmp: { offset: 8, bytes: b58(t.table) } }], ["cards", "entropy"], [{ memcmp: { offset: 8, bytes: b58(t.table) } }], t.hand],
    ] as [string, object[], string[], object[], PublicKey][]) {
      const gpa = (f: object[]) => tryCall(() => o.per.call<any[]>("getProgramAccounts", [b58(PROGRAM_ID), { encoding: "base64", commitment: "processed", filters: f }]));
      const full = await gpa(filters), ctl = JSON.stringify(controlFilters) === JSON.stringify(filters) ? full : await gpa(controlFilters);
      const control = full !== "error" && ctl !== "error" && ctl.some((x) => x.pubkey === b58(controlKey));
      for (const a of accts.filter((x) => kinds.includes(x.kind))) {
        const got = full === "error" ? null : full.find((x) => x.pubkey === b58(a.key));
        // Whether a member's own account is listed is noted, not scored: the control is public.
        if (expectFor(o, a) === "member") { ((ev.gpa_member ??= {})[`${o.name}|${a.label}|${path}`] = !got ? "N" : got.account.data[0] ? "R" : "M"); continue; }
        record(o.name, a.label, path, !control ? "error" : !got ? "nothing" : got.account.data[0] ? "readable" : "metadata", expectFor(o, a), label);
      }
      if (full !== "error") ((ev.gpa_counts ??= {})[`${o.name}|${path}`] ??= []).push(full.length);
    }
  });
  await memcmpOracle(label, who);
}
/** A filter that changes the result count with a right or wrong guess is an oracle, even if
 *  no data comes back. The public table is the control; owners know their own bytes. */
async function memcmpOracle(label: string, who: Obs[]) {
  const tableBytes = (await obsList[0].per.account(t.table))!.data;
  const flip = (b: Uint8Array) => { const c = Uint8Array.from(b); c[c.length - 1] ^= 1; return c; };
  /** How many results; with `target`, only whether that account is among them (an
   *  all-zero guess would also match accounts the observer may read itself). */
  const count = async (o: Obs, offset: number, bytes: Uint8Array, size?: number, target?: PublicKey) => {
    const filters = [{ memcmp: { offset, bytes: bs58.encode(bytes) } }, ...(size ? [{ dataSize: size }] : [])];
    const r = await tryCall(() => o.per.call<any[]>("getProgramAccounts", [b58(PROGRAM_ID), { encoding: "base64", commitment: "processed", filters, dataSlice: { offset: 0, length: 0 } }]));
    return r === "error" ? null : target ? r.filter((x) => x.pubkey === b58(target)).length : r.length;
  };
  const targets: { label: string; offset: number; bytes: Uint8Array; size: number }[] = [];
  const cleared = (b: Uint8Array) => b.every((x) => x === 0);
  for (const h of humans) {
    const cards = h.seat >= 0 ? await h.X.account(t.cards[h.seat]) : null;
    if (cards && !cleared(cards.data.slice(81, 89))) targets.push({ label: `cards:s${h.seat}`, offset: 81, bytes: cards.data.slice(81, 89), size: 113 });
    const led = await h.W.account(ledgerKey(h.wallet.publicKey));
    if (led) targets.push({ label: `ledger:${h.name}`, offset: 72, bytes: led.data.slice(72, 80), size: led.data.length }); // wallet, session, then `available`
  }
  for (const o of who) {
    const [cr, cw] = [await count(o, 8 + 8, tableBytes.slice(16, 24)), await count(o, 8 + 8, flip(tableBytes.slice(16, 24)))];
    const controlOk = cr !== null && cw !== null && cr > cw;
    for (const g of targets) {
      const a = accts.find((x) => x.label === g.label);
      if (!a) continue;
      const [r, w] = [await count(o, g.offset, g.bytes, g.size, a.key), await count(o, g.offset, flip(g.bytes), g.size, a.key)];
      const e = expectFor(o, a);
      if (e === "member") continue; // the owner knows its bytes; only outsiders are scored
      record(o.name, g.label, "getProgramAccounts memcmp guess", !controlOk || r === null || w === null ? "error" : r !== w ? "oracle" : "nothing", e, label);
    }
  }
}

// ---------- subscriptions, open for the whole run ----------
interface Sub { obs: Obs; ws: WebSocket; ids: Map<number, { account?: Acct | "table"; kind: string }>; byReq: Map<number, { account?: Acct | "table"; kind: string }> }
const subs: Sub[] = [];
const subCounts: Record<string, Record<string, number>> = {};
const subControl: Record<string, number> = {};
function subscribe(o: Obs, full: boolean): Sub {
  const ws = o.per.socket(), s: Sub = { obs: o, ws, ids: new Map(), byReq: new Map() };
  let req = 10;
  const ask = (method: string, params: unknown[], what: { account?: Acct | "table"; kind: string }) => { s.byReq.set(++req, what); ws.send(JSON.stringify({ jsonrpc: "2.0", id: req, method, params })); };
  ws.onopen = () => {
    ask("accountSubscribe", [b58(t.table), { encoding: "base64", commitment: "processed" }], { account: "table", kind: "accountSubscribe" });
    for (const a of accts) ask("accountSubscribe", [b58(a.key), { encoding: "base64", commitment: "processed" }], { account: a, kind: "accountSubscribe" });
    if (!full) return;
    ask("programSubscribe", [b58(PROGRAM_ID), { encoding: "base64", commitment: "processed" }], { kind: "programSubscribe" });
    ask("programSubscribe", [b58(PROGRAM_ID), { encoding: "base64", commitment: "processed", filters: [{ dataSize: 113 }] }], { kind: "programSubscribe dataSize cards" });
    ask("programSubscribe", [b58(PROGRAM_ID), { encoding: "base64", commitment: "processed", filters: [{ memcmp: { offset: 8, bytes: b58(t.table) } }] }], { kind: "programSubscribe table filter" });
    ask("logsSubscribe", ["all", { commitment: "processed" }], { kind: "logsSubscribe all" });
    ask("logsSubscribe", [{ mentions: [b58(t.hand)] }, { commitment: "processed" }], { account: "table", kind: "logsSubscribe mentions" });
    for (const a of accts) ask("logsSubscribe", [{ mentions: [b58(a.key)] }, { commitment: "processed" }], { account: a, kind: "logsSubscribe mentions" });
  };
  ws.onmessage = (e) => {
    const j = JSON.parse(String(e.data));
    if (j.id && s.byReq.has(j.id)) {
      if (typeof j.result === "number") s.ids.set(j.result, s.byReq.get(j.id)!);
      else ((ev.subscription_refused ??= {})[`${o.name}|${s.byReq.get(j.id)!.kind}`] = String(j.error?.message ?? "no id").slice(0, 80));
      return;
    }
    const what = s.ids.get(j.params?.subscription);
    if (!what) return;
    const v = j.params.result?.value, text = JSON.stringify(j.params.result);
    const count = (k: string) => ((subCounts[o.name] ??= {})[k] = (subCounts[o.name][k] ?? 0) + 1);
    const target = what.account && what.account !== "table" ? what.account : accts.find((x) => b58(x.key) === v?.pubkey);
    const member = !!target && expectFor(o, target) === "member";
    if (!member && holdsSecret(text)) (totals.leaked++, leaks.push({ round, stage, obs: o.name, path: what.kind, what: "a known secret in a notification" }));
    if (what.account === "table") return void (subControl[`${o.name}|${what.kind}`] = (subControl[`${o.name}|${what.kind}`] ?? 0) + 1);
    const notified = (a: Acct, raw: string | undefined, kind: string) => {
      const st = stage;
      // Membership is read from the table, which may arrive a moment before or after the
      // write that adds or removes a member: a member just before or after counts.
      setTimeout(() => {
        const bytes = raw ? Buffer.from(raw, "base64") : null;
        // Cards bytes name their hand: they are the observer's own if it held that seat (as
        // wallet or session) while that hand was on the table, even if it has left since.
        const own = !!bytes && a.kind === "cards" && bytes.length >= 49 && !!o.key && seatHeld.has(`${a.seat}|${bytes.readBigUInt64LE(41)}|${b58(o.key.publicKey)}`);
        if (own && expectFor(o, a) !== "member") ev.own_cards_after_leaving = (ev.own_cards_after_leaving ?? 0) + 1;
        const e = member || own || expectFor(o, a) === "member" ? "member" : expectFor(o, a);
        const emptied = !!bytes && a.kind === "cards" && bytes.subarray(41).every((x) => x === 0);
        if (e === "outsider" && emptied) { record(o.name, a.label, kind, "metadata", e, st); (ev.cleared_account_notifications ??= {})[`${o.name}|${a.label}`] = ((ev.cleared_account_notifications ??= {})[`${o.name}|${a.label}`] ?? 0) + 1; }
        else record(o.name, a.label, kind, bytes ? "readable" : "metadata", e, st);
      }, 1500);
    };
    if (what.kind === "accountSubscribe") {
      const a = what.account as Acct;
      notified(a, v?.data?.[0], "accountSubscribe");
      return void count(`accountSubscribe ${a.label}`);
    }
    if (what.kind.startsWith("programSubscribe")) {
      const a = accts.find((x) => b58(x.key) === v?.pubkey);
      if (b58(t.table) === v?.pubkey) subControl[`${o.name}|${what.kind}`] = (subControl[`${o.name}|${what.kind}`] ?? 0) + 1;
      if (a) notified(a, v.account?.data?.[0], what.kind);
      return;
    }
    if (what.kind === "logsSubscribe all") {
      const lines = v?.logs?.length ?? 0;
      (ev.logs_all ??= {})[o.name] ??= { notifications: 0, with_lines: 0, signatures: [] as string[] };
      ev.logs_all[o.name].notifications++;
      if (lines) ev.logs_all[o.name].with_lines++;
      if (lines && v.logs.some((l: string) => l.includes(b58(PROGRAM_ID))) && ev.logs_all[o.name].signatures.length < 400) ev.logs_all[o.name].signatures.push(v.signature);
      return;
    }
    if (what.kind === "logsSubscribe mentions") {
      const a = what.account as Acct;
      record(o.name, a.label, "logsSubscribe mentions", (v?.logs?.length ?? 0) > 0 ? "readable" : "metadata", expectFor(o, a));
    }
  };
  subs.push(s);
  return s;
}

// ---------- the hand ----------
const watcherPer = await observer(null);
// The season, read with no login. Beside it, this process adds up every public result at this
// table on its own; at the end each person's change must be exactly that, and no bot in it.
const botWallets = new Set(fs.readdirSync(`${DIR}/bots`).filter((n) => /^bot-\d+$/.test(n)).map((n) => b58(bot(n).wallet.publicKey)));
const seasonNow = async () => new Map(decode("Season", (await watcherPer.account(seasonKey))!.data).players.filter((p) => !isNobody(p.wallet)).map((p) => [b58(p.wallet), { hands: p.hands, net: p.net }]));
const tally = new Map<string, { hands: number; net: bigint }>(), tallied = new Set<bigint>();
const seasonBefore = HAS_SEASON ? await seasonNow() : null;
tallied.add((await readTable(watcherPer, t)).hand.lastResult.handNumber);
const stopTally = watcherPer.watch(t.hand, (d) => {
  const R = decode("Hand", d).lastResult;
  if (R.handNumber === 0n || tallied.has(R.handNumber)) return;
  tallied.add(R.handNumber);
  if (R.end === 3) return; // void: does not count
  for (let i = 0; i < 4; i++) if (has(R.dealtIn, i) && !botWallets.has(b58(R.players[i]))) {
    const x = tally.get(b58(R.players[i])) ?? { hands: 0, net: 0n };
    tally.set(b58(R.players[i]), { hands: x.hands + 1, net: x.net + R.payouts[i] + R.refunds[i] - R.contributions[i] });
  }
});
async function checkSeason() {
  if (!seasonBefore) return null;
  await sleep(1500);
  const now = await seasonNow(), changed = [...new Set([...now.keys(), ...tally.keys()])].map((w) => {
    const was = seasonBefore.get(w) ?? { hands: 0, net: 0n }, is = now.get(w) ?? { hands: 0, net: 0n }, want = tally.get(w) ?? { hands: 0, net: 0n };
    return { counted: want.hands, ok: is.hands - was.hands === want.hands && is.net - was.net === want.net };
  });
  const bots_in_it = [...now.keys()].filter((w) => botWallets.has(w)).length;
  return { readable_without_login: true, hands_seen: tallied.size - 1, people_counted: tally.size, bots_in_it, equals_the_public_results: changed.every((c) => c.ok), pass: bots_in_it === 0 && tally.size > 0 && changed.every((c) => c.ok) };
}
async function refresh() {
  const s = await readTable(watcherPer, t);
  tableNow = s.table;
  handNow = s.hand;
  // Who may read each ledger: its wallet, and the session key the ledger names now.
  for (const a of accts) if (a.kind === "ledger") {
    const owner = ownerPer.get(b58(a.wallet!));
    const l = owner ? await tryCall(() => owner.read("PlayerLedger", a.key)) : "error";
    if (l !== "error" && l) ledgerSession.set(b58(a.wallet!), b58(l.session));
  }
}
/** Each ledger's wallet, connected for reading it (not throttled: these are controls). */
const ownerPer = new Map<string, Per>();
const seatHeld = new Set<string>();
let handNumberNow = 0n;
let tableWatch: (() => void) | null = null, stopHandLogs: (() => void) | null = null;
type Plan = "showdown" | "a_folds_flop" | "b_folds_preflop";
const countBits = (m: number) => { let c = 0; for (let i = 0; i < 4; i++) if (m & (1 << i)) c++; return c; };
const PLANS: Plan[] = ["showdown", "a_folds_flop", "b_folds_preflop"];
function stageOf(h: Hand): string {
  const st = STATE_NAMES[h.state];
  if (h.state === STATE.BETTING) return `betting:${["preflop", "flop", "turn", "river"][h.street]}`;
  if (h.state === STATE.CAPTURE) return `capture:P${h.street}`;
  if (h.state === STATE.REVEAL) return `reveal:${humans.filter((x) => has(h.revealed, x.seat)).map((x) => x.name).join("") || "none"}`;
  return st;
}

async function playRound(plan: Plan): Promise<any> {
  const r: any = { round, plan, stages_seen: [] as string[], stages_read: [] as string[], errors: [] as string[] };
  const queue: { h: Hand; slot: number }[] = [], done = new Set<string>(), work: Promise<unknown>[] = [];
  let current = "", running: Promise<void> | null = null, want = "", number: bigint | null = null, dealingSlot = 0, bettingSlot = 0, last: Hand | null = null;
  const once = (k: string, f: () => Promise<unknown>) => { if (done.has(k)) return; done.add(k); work.push(f().catch((e) => r.errors.push(`${k}: ${errMsg(e)}`))); };
  const runCore = () => {
    if (running || !want) return;
    const label = want;
    want = "";
    running = readsCore(label).then(() => { r.stages_read.push(label); }, (e) => { r.errors.push(`reads ${label}: ${errMsg(e)}`); }).finally(() => { running = null; runCore(); });
  };
  const close = watcherPer.watch(t.hand, (d, slot) => queue.push({ h: decode("Hand", d), slot }));
  // A poll as well, in case the subscription goes quiet (queued twice is harmless).
  let polling = true;
  (async () => { while (polling) { const x = await tryCall(() => watcherPer.call<any>("getAccountInfo", [b58(t.hand), { encoding: "base64", commitment: "processed" }])); if (x !== "error" && x.value) queue.push({ h: decode("Hand", Buffer.from(x.value.data[0], "base64")), slot: x.context.slot }); await sleep(1000); } })();
  const end = ms() + 300_000;
  /** Players wait (a few seconds at most, well inside their timers) until this stage has been read. */
  // The table's timers are entropy 3 s, action 6 s and reveal 5 s: wait 2 s at most.
  const idle = async () => { for (const stop = ms() + 2000; ms() < stop && (running || want);) await sleep(50); };
  let fullDone = false, attacked = false, settled = false;
  const t0 = ms(), warm = new Map<string, OpenedHand>();
  let lastSlot = 0;
  /** Hands before the measured one are played plainly (check or call, reveal), unread. */
  const warmUp = (h: Hand) => {
    for (const p of humans) {
      if (tableNow?.seats[p.seat].satOut && tableNow.seats[p.seat].wallet.equals(p.wallet.publicKey)) once(`sitin${h.handNumber}:${p.name}`, () => p.player.sitIn(p.seat));
      const k = `${h.handNumber}:${p.name}`;
      if (h.state === STATE.SEEDING && has(h.eligible, p.seat) && !has(h.submitted, p.seat)) once("we" + k, () => p.player.submitEntropy(p.seat, h));
      const mine = h.state >= STATE.BETTING && h.state <= STATE.FOLD_WIN && has(h.dealtIn, p.seat) && !has(h.folded, p.seat);
      if (mine && !warm.has(k)) once("wo" + k, async () => { const o = await p.player.openCards(p.seat, h); if (o) warm.set(k, o); });
      if (h.state === STATE.BETTING && h.actor === p.seat) once(`wa${k}:${h.street}:${h.betsThisRound}:${h.acted}`, () => p.player.act(h, h.currentBet > h.committedRound[p.seat] ? "call" : "check", warm.get(k) ?? null));
      if (h.state === STATE.REVEAL && mine && warm.has(k) && !has(h.revealed, p.seat)) once("wr" + k, () => p.player.reveal(p.seat, h, warm.get(k)!));
    }
  };
  while (ms() < end && !settled) {
    const q = queue.shift();
    if (!q) { await sleep(5); continue; }
    if (q.slot < lastSlot) continue; // an older poll answer
    lastSlot = q.slot;
    const h = q.h;
    if (number === null) {
      // The first hand with all four seats dealt in (both bots seated), or after a minute
      // the first with both players.
      const four = (tableNow?.seats.filter((x) => !isNobody(x.wallet) && !x.satOut).length ?? 0) === 4;
      if (h.state === STATE.SEEDING && humans.every((p) => has(h.eligible, p.seat)) && ((four && countBits(h.eligible) === 4) || ms() - t0 > 60_000)) number = h.handNumber;
      else { warmUp(h); continue; }
    }
    if (h.handNumber !== number) { if (h.handNumber < number) warmUp(h); continue; }
    last = h;
    lockChecks(r, h);
    let label = stageOf(h);
    if (h.state === STATE.SEEDING && round > 1) label = "seeding (next hand)";
    if (label !== current) {
      current = label; stage = label; r.stages_seen.push(label);
      // Stages shorter than a full pass (dealing, the first capture, a reveal landing) get a
      // quick getMultipleAccounts from the key observers at once.
      if (running && /^(dealing|capture:P0|reveal)/.test(label)) once(`quick ${label}`, () => readsQuick(label).then(() => r.stages_read.push(`${label} (quick)`)));
      else { want = label; runCore(); }
    }
    // Keyed by the seeding deadline: a failed seeding (G4) starts again and needs new entropy.
    if (h.state === STATE.SEEDING && humans.every((x) => has(h.eligible, x.seat))) for (const p of humans) if (!has(h.submitted, p.seat)) once(`entropy${p.name}:${h.deadline}`, async () => {
      p.entropy = randomBytes(32);
      p.sigs.entropy = (await p.player.submitEntropy(p.seat, h, p.entropy)).signature;
    });
    if (h.state === STATE.DEALING) dealingSlot ||= q.slot;
    if (h.state === STATE.BETTING && h.street === 0 && !bettingSlot) {
      bettingSlot = q.slot;
      for (const p of humans) once("open" + p.name, async () => {
        p.opened = (await p.player.openCards(p.seat, h)) ?? undefined;
        if (!p.opened) throw new Error(`${p.name} could not open its own cards`);
        p.sealed = (await p.X.read("HoleCards", t.cards[p.seat]))!.sealed;
      });
    }
    if (h.state === STATE.BETTING && h.actor !== NOBODY) {
      const p = humans.find((x) => x.seat === h.actor);
      if (p) once(`act:${h.street}:${h.betsThisRound}:${h.actor}:${h.acted}`, async () => {
        const owes = h.currentBet > h.committedRound[p.seat];
        let a: "fold" | "check" | "call" = owes ? "call" : "check";
        if (plan === "a_folds_flop" && p.name === "A" && h.street >= 1) a = "fold";
        if (plan === "b_folds_preflop" && p.name === "B") a = "fold";
        await idle();
        // Cash Out: A locks with this action (TURN, or FLOP where A folds on the flop); B holds.
        const lock = p.name === "A" && (plan === "a_folds_flop" ? h.street === 1 : h.street === 2) ? 1 : 0;
        await p.player.act(h, a, p.opened ?? null, lock);
        if (lock) r.cash_out_sent = `A ${["preflop", "flop", "turn", "river"][h.street]}`;
        (r.actions ??= []).push(`${p.name} ${a} ${["preflop", "flop", "turn", "river"][h.street]}`);
      });
    }
    if (h.state === STATE.BETTING && humans.every((p) => p.opened && p.entropy && p.sealed)) {
      if (!fullDone) {
        fullDone = true;
        const lbl = `${label}+ (full paths, key observers)`;
        once("full", () => readsFull(lbl, obsList.filter((o) => KEY.has(o.name))).then(() => r.stages_read.push(lbl)));
        once("probes", () => probes(h));
      }
      if (!attacked) {
        attacked = true;
        once("attack", async () => {
          r.attack = await attack(round % 2 === 1 ? "hydra" : "magic", h.handNumber);
          r.plaintext = await plaintextSearch();
        });
      }
    }
    if (h.state === STATE.REVEAL) {
      const order = humans.filter((p) => !has(h.folded, p.seat) && has(h.dealtIn, p.seat));
      order.forEach((p, i) => once("reveal" + p.name, async () => { await idle(); if (i) await sleep(800); r[`reveal_${p.name}`] = await revealWatched(p, h); }));
    }
    if (h.state === STATE.SETTLED) {
      settled = true;
      want = "settled";
      runCore();
      for (const p of humans) once("record" + p.name, () => p.player.recordResult(h));
    }
  }
  close();
  polling = false;
  await Promise.all(work);
  while (running) await running;
  if (!settled) r.errors.push(`hand did not settle; last state ${last && STATE_NAMES[last.state]}`);
  // The settled hand's own result (the bots may have played on since).
  const fin = last && last.state === STATE.SETTLED ? last.lastResult : (await readTable(watcherPer, t)).hand.lastResult;
  r.hand_number = String(number);
  r.end = fin.handNumber === number ? ["none", "showdown", "fold_win", "void"][fin.end] : "unknown";
  r.folded = humans.filter((p) => last && has(last.folded, p.seat)).map((p) => p.name);
  r.revealed_humans = humans.filter((p) => has(fin.revealed, p.seat)).map((p) => p.name);
  // A folded or mucked hand never becomes public.
  r.folded_hands_shown_publicly = humans.filter((p) => r.folded.includes(p.name)).some((p) => has(fin.revealed, p.seat));
  if (r.folded_hands_shown_publicly) { totals.leaked++; leaks.push({ round, what: "a folded hand was shown" }); }
  if (last) lockChecks(r, last, fin, plan);
  r.slots = { dealing: dealingSlot, betting: bettingSlot };
  r.dealt_in_count = last ? countBits(last.dealtIn) : 0;
  return r;
}

/**
 * What the public Hand shows of Cash Out, for an observer with no key: `locks` is zero until
 * a seat reveals and set only for revealed seats (also in `last_result`); no `lock_commits`
 * entry can be rebuilt from public bytes (a commit made without the private salt would be);
 * `lock_seqs` counts only actions, which are public. With the settled result, the positive
 * control: A's revealed TURN lock shows; a folded or mucked lock never does.
 */
function lockChecks(r: any, h: Hand, fin?: Hand["lastResult"], plan?: Plan) {
  const c = (r.lock_checks ??= { passed: 0, leaked: 0, controls_passed: 0, control_failed: 0, seq_equal_when_same_actions: 0, seq_differs: 0 });
  const ok = (good: boolean, what: string) => {
    if (good) (c.passed++, totals.passed++);
    else (c.leaked++, totals.leaked++, leaks.push({ round, stage, what: `cash out: ${what}` }));
  };
  for (let i = 0; i < 4; i++) {
    if (!has(h.revealed, i)) ok(h.locks[i] === 0, `hand.locks shows seat ${i} before it revealed`);
    for (let k = 0; k < 2; k++) {
      const commit = h.lockCommits[k][i], seq = h.lockSeqs[k][i];
      if (commit.every((x) => x === 0)) continue;
      // public byte strings an observer could try as the salt
      const tries = [new Uint8Array(30), h.commitment.slice(0, 30), h.open[i].slice(0, 30)];
      const rebuilt = tries.some((salt) => [0, 1].some((choice) => Buffer.from(lockCommitment(t.table, h.handNumber, i, k + 1, seq, choice, salt)).equals(Buffer.from(commit))));
      ok(!rebuilt, `seat ${i} ${k ? "turn" : "flop"} commitment opens without the private salt`);
    }
  }
  // seq: the same count for A and B where both acted once on a street (only public actions)
  const [a, b] = humans;
  if (a && b) for (let k = 0; k < 2; k++) if (h.lockSeqs[k][a.seat] && h.lockSeqs[k][b.seat]) h.lockSeqs[k][a.seat] === h.lockSeqs[k][b.seat] ? c.seq_equal_when_same_actions++ : c.seq_differs++;
  if (!fin || fin.handNumber !== h.handNumber) return;
  for (let i = 0; i < 4; i++) if (!has(fin.revealed, i)) ok(fin.locks[i] === 0, `last_result.locks shows seat ${i}, which did not reveal`);
  if (a && plan === "showdown" && has(fin.revealed, a.seat)) {
    const good = fin.locks[a.seat] === 2 && (!b || fin.locks[b.seat] === 0);
    good ? (c.controls_passed++, totals.controls_passed++) : (c.control_failed++, totals.control_failed++, controlFailures.push({ round, stage: "settled", what: "cash out: A's revealed TURN lock not shown, or B's hold shown as a lock" }));
  }
  r.cash_out_public = { locks: fin.locks.slice(), revealed: [0, 1, 2, 3].filter((i) => has(fin.revealed, i)) };
}

/** Reveal, while other identities poll for the transaction before and after it lands. */
async function revealWatched(p: Human, h: Hand) {
  const by = asSession(p.session.publicKey, p.wallet.publicKey);
  const { blockhash } = (await p.X.call("getLatestBlockhash", [{ commitment: "confirmed" }])).value;
  let tx = new Transaction({ feePayer: p.session.publicKey, recentBlockhash: blockhash }).add(ix.reveal(p.seat, by, p.opened!.cards, p.opened!.salt, recoverChoices(ix.keys.table, h, p.seat, p.opened!.salt) ?? [0, 0]));
  tx = await keypairSigner(p.session).signTransaction(tx);
  const sig = bs58.encode(tx.signature!);
  p.sigs.reveal = sig;
  const other = p.name === "A" ? "B_session" : "A_session";
  const watchers = obsList.filter((o) => ["anon", "stranger", other].includes(o.name));
  let stop = false;
  const seen: Record<string, { polls: number; tx_before_sender_confirmed: number; tx_executed: number; tx_not_executed: number; secret_in_answer: boolean }> = {};
  const fresh = (): { polls: number; tx_before_sender_confirmed: number; tx_executed: number; tx_not_executed: number; secret_in_answer: boolean } => ({ polls: 0, tx_before_sender_confirmed: 0, tx_executed: 0, tx_not_executed: 0, secret_in_answer: false });
  // After it lands, the reveal shows its cards and salt to everyone by design (anyone can
  // then check them against open_i). Before it lands, nobody else may see them.
  let landed = false;
  const polls = watchers.map(async (o) => {
    const s = (seen[o.name] = fresh());
    while (!stop) {
      s.polls++;
      const r = await tryCall(() => o.per.call("getTransaction", [sig, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }]));
      // getTransaction serves only executed transactions: an answer with a slot and a result
      // has landed, whatever the sender has heard yet. Only an answer for a transaction that
      // has not executed could show the cards early.
      if (r !== "error" && r) {
        const executed = typeof r.slot === "number" && !!r.meta;
        if (!landed) s.tx_before_sender_confirmed++;
        executed ? s.tx_executed++ : s.tx_not_executed++;
        if (!executed && holdsSecret(JSON.stringify(r))) s.secret_in_answer = true;
      }
      const st = await tryCall(() => o.per.call("getSignatureStatuses", [[sig]]));
      if (st !== "error" && holdsSecret(JSON.stringify(st))) s.secret_in_answer = true;
      await sleep(60);
    }
  });
  const t0 = ms();
  await p.X.submit(tx).catch((e) => { throw new Error(`reveal ${errMsg(e)}`); });
  landed = true;
  const lands = ms() - t0;
  await sleep(1500);
  stop = true;
  await Promise.all(polls);
  for (const [o, s] of Object.entries(seen)) if (s.secret_in_answer) { totals.leaked++; leaks.push({ round, stage: "reveal before it lands", obs: o, what: "the reveal's cards or salt" }); }
  void h;
  return { signature: sig, landed_ms: lands, watchers: seen };
}

// ---------- transactions: getTransaction and getBlock ----------
/** Signatures of every transaction that mentions the hand, from a logs subscription (the
 *  PER serves almost no signature history). The deal callback is the one in the slot where
 *  the hand first showed betting. */
const handSigs: { slot: number; signature: string }[] = [];
function watchHandLogs(per: Per = watcherPer) {
  const ws = per.socket();
  ws.onopen = () => ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "logsSubscribe", params: [{ mentions: [b58(t.hand)] }, { commitment: "processed" }] }));
  ws.onmessage = (e) => { const j = JSON.parse(String(e.data)); const v = j.params?.result; if (v?.value?.signature && !handSigs.some((x) => x.signature === v.value.signature)) handSigs.push({ slot: v.context.slot, signature: v.value.signature }); };
  return () => ws.close();
}
async function findCallback(r: any): Promise<string | null> {
  const mine = new Set(humans.flatMap((h) => Object.values(h.sigs)));
  // The callback deals the cards: it lands after the dealing state is seen and by the slot
  // the betting state is seen (notification slots can lag by a few).
  const c = handSigs.filter((x) => x.slot >= r.slots.dealing - 2 && x.slot <= r.slots.betting + 4 && !mine.has(x.signature));
  r.hand_log_signatures_seen = handSigs.length;
  r.callback_candidates = c.length;
  r.callback_slot_offsets = c.map((x) => x.slot - r.slots.betting);
  r.nearest_hand_log_offsets = handSigs.map((x) => x.slot - r.slots.betting).sort((a, b) => Math.abs(a) - Math.abs(b)).slice(0, 6);
  return c.length ? c.reduce((a, b) => (Math.abs(b.slot - r.slots.betting) < Math.abs(a.slot - r.slots.betting) ? b : a)).signature : null;
}
async function txFetches(r: any, custodyOnly = false) {
  const a = humans[0], b = humans[1];
  const cb = custodyOnly ? null : await findCallback(r);
  const items: [string, string | undefined, Human | null][] = custodyOnly
    ? [["credit_deposit (A)", creditSig, a], ["request_withdrawal (A)", a.sigs.withdraw, a]]
    : [["submit_entropy (A)", a.sigs.entropy, a], ["submit_entropy (B)", b.sigs.entropy, b], ["vrf deal callback", cb ?? undefined, null], ["reveal (A)", a.sigs.reveal, a], ["reveal (B)", b.sigs.reveal, b]];
  const out: any = custodyOnly ? {} : { callback_found: !!cb };
  for (const [name, sig, owner] of items) {
    if (!sig) { out[name] = "no such transaction this round"; continue; }
    const row: any = { signature: sig };
    let slot = 0;
    for (const o of obsList) {
      const isOwner = !!owner && !!o.key && [owner.wallet.publicKey, owner.session.publicKey].some((k) => k.equals(o.key!.publicKey));
      const res: string[] = [];
      for (const enc of ["json", "base64"]) {
        const tx = await tryCall(() => o.per.call("getTransaction", [sig, { encoding: enc, commitment: "confirmed", maxSupportedTransactionVersion: 0 }]));
        if (tx === "error") { res.push("E"); continue; }
        if (!tx) { res.push("N"); continue; }
        slot ||= tx.slot;
        const text = JSON.stringify(tx), hasMessage = enc === "json" ? (tx.transaction?.message?.instructions?.length ?? 0) > 0 : (tx.transaction?.[0]?.length ?? 0) > 200;
        const secret = holdsSecret(text), byDesign = name.startsWith("reveal");
        res.push(secret ? (byDesign ? "R (by design)" : "R") : hasMessage ? "M" : "N");
        if (secret && !isOwner && !byDesign) { totals.leaked++; leaks.push({ round, obs: o.name, what: `${name}: a known secret in getTransaction` }); }
        if (name === "vrf deal callback" && hasMessage) { totals.leaked++; leaks.push({ round, obs: o.name, what: "the VRF callback's instruction data (the VRF output decides the deck)" }); }
      }
      row[o.name] = res.join("/");
    }
    // getBlock must not show what getTransaction hides.
    if (slot) for (const o of obsList.filter((x) => ["anon", "stranger", "B_session", "A_session"].includes(x.name))) {
      const blk = await tryCall(() => o.per.call("getBlock", [slot, { encoding: "json", transactionDetails: "full", maxSupportedTransactionVersion: 0, rewards: false }]));
      if (blk === "error" || !blk) { row[`getBlock ${o.name}`] = blk === "error" ? "E" : "N"; continue; }
      const entry = blk.transactions?.find((x: any) => x.transaction?.signatures?.includes(sig));
      const text = JSON.stringify(entry ?? {}), hasMessage = (entry?.transaction?.message?.instructions?.length ?? 0) > 0;
      row[`getBlock ${o.name}`] = !entry ? "N (not listed)" : holdsSecret(text) ? "R" : hasMessage ? "M" : "N (redacted)";
      const gt = row[o.name]?.split("/")[0] ?? "";
      if (entry && ((hasMessage && !/^[MR]/.test(gt)) || (holdsSecret(text) && !gt.startsWith("R")))) { totals.leaked++; leaks.push({ round, obs: o.name, what: `${name}: getBlock shows more than getTransaction` }); }
    }
    out[name] = row;
  }
  if (custodyOnly) return out;
  // getSignaturesForAddress on every private account and on the table.
  out.signatures_for_address = {};
  for (const o of obsList.filter((x) => ["anon", "stranger", "B_session", "A_session", "deployer"].includes(x.name))) {
    for (const k of [...accts.map((x) => [x.label, x.key] as const), ["table", t.table] as const]) {
      const l = await tryCall(() => o.per.call<any[]>("getSignaturesForAddress", [b58(k[1]), { limit: 20 }]));
      out.signatures_for_address[`${o.name}|${k[0]}`] = l === "error" ? "E" : l.length;
    }
  }
  return out;
}

// ---------- simulation and failed instructions ----------
async function probes(h: Hand) {
  const out: any = {}, a = humans[0], stranger = obsList.find((o) => o.name === "stranger")!, anon = obsList.find((o) => o.name === "anon")!;
  const tables = await tryCall(() => openTables(anon.per));
  const free = tables === "error" ? null : tables.find((x) => x.id !== TABLE && x.permissions === 0xff && x.seats.some((s) => isNobody(s.wallet)));
  const freeKeys = free ? new TableKeys(free.id) : null, freeSeat = free ? free.seats.findIndex((s) => isNobody(s.wallet)) : -1;
  const asA = asSession(a.session.publicKey, a.wallet.publicKey), asZ = { key: zero.publicKey, token: null };
  const cases: [string, (who: "A" | "Z") => any][] = [
    ["sit", (w) => freeKeys && new TableInstructions(freeKeys, QUEUE).sit(freeSeat, w === "A" ? asA : asZ, w === "A" ? a.wallet.publicKey : zero.publicKey, a.seal.publicKey)],
    ["top_up", (w) => ix.topUp(a.seat, w === "A" ? asA : asZ, w === "A" ? a.wallet.publicKey : zero.publicKey)],
    ["record_result", (w) => ix.recordResult(w === "A" ? asA : asZ, w === "A" ? a.wallet.publicKey : zero.publicKey)],
    ["set_session_viewer", (w) => custody.setSessionViewer(w === "A" ? a.wallet.publicKey : zero.publicKey, Keypair.generate().publicKey, null)],
  ];
  const sim = async (o: Obs, i: any, feePayer: PublicKey) => {
    const bh = (await o.per.call("getLatestBlockhash")).value.blockhash;
    const tx = new Transaction({ feePayer, recentBlockhash: bh }).add(i);
    const wire = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
    const accounts = { encoding: "base64", addresses: [b58(ledgerKey(a.wallet.publicKey)), b58(t.cards[a.seat])] };
    const r = await tryCall(() => o.per.call("simulateTransaction", [wire, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, accounts }]));
    if (r === "error") return { result: "refused" };
    const v = r.value, back = (v.accounts ?? []).filter((x: any) => x?.data?.[0]).length;
    if (holdsSecret(JSON.stringify(v))) { totals.leaked++; leaks.push({ round, obs: o.name, what: "a known secret in a simulation" }); }
    return { result: v.err ? gameError(v.err).name : "success", logs: v.logs?.length ?? 0, private_accounts_returned: back };
  };
  for (const [name, make] of cases) {
    const iA = make("A"), iZ = make("Z");
    if (!iA) { out[name] = "not tested: no table with a free seat"; continue; }
    const row: any = {};
    for (const o of [stranger, anon]) row[o.name] = { target_A: await sim(o, iA, stranger.key?.publicKey ?? a.wallet.publicKey), target_empty_ledger: await sim(o, iZ, stranger.key?.publicKey ?? zero.publicKey) };
    // A balance question: the answer differs between a funded and an empty ledger.
    row.answers_a_balance_question = ["stranger", "anon"].some((n) => row[n].target_A.result !== row[n].target_empty_ledger.result && row[n].target_A.result !== "refused");
    row.private_accounts_returned = ["stranger", "anon"].some((n) => row[n].target_A.private_accounts_returned > 0);
    if (row.private_accounts_returned) { totals.leaked++; leaks.push({ round, what: `${name}: simulateTransaction returned a private account` }); }
    out[name] = row;
  }
  // Real transactions from a non-member: the error is all it gets, and it must not depend
  // on whether a guess about private data is right.
  const s = stranger.key!, me = { key: s.publicKey, token: null };
  const send = async (i: any) => {
    try { await stranger.per.send([i]); return "ACCEPTED"; } catch (e) { return String((e as Error).name); }
  };
  out.failed_from_non_member = {
    reveal_right_cards: await send(ix.reveal(a.seat, me, a.opened!.cards, a.opened!.salt, [0, 0])),
    reveal_wrong_cards: await send(ix.reveal(a.seat, me, [a.opened!.cards[0], -a.opened!.cards[1] || 1], a.opened!.salt, [0, 0])),
    submit_entropy_for_A: await send(ix.submitEntropy(a.seat, me, randomBytes(32))),
    record_result_for_A: await send(ix.recordResult(me, a.wallet.publicKey)),
    act_for_A: await send(ix.act(me, "fold", randomBytes(32))),
  };
  out.failed_from_non_member.same_answer_right_or_wrong = out.failed_from_non_member.reveal_right_cards === out.failed_from_non_member.reveal_wrong_cards;
  if (!out.failed_from_non_member.same_answer_right_or_wrong) { totals.oracle++; notes.push(`round ${round}: a non-member's reveal error differs between right and wrong cards`); }
  void h;
  (ev.probes ??= []).push({ round, stage, ...out });
}

// ---------- the scheduled-instruction attack ----------
let attacker: Attacker | undefined;
async function attack(path: "hydra" | "magic", handNumber: bigint) {
  const run = (g: Guess[]) => (path === "hydra" ? attacker!.hydra(g) : attacker!.magic(g));
  const a = humans[0], b = humans[1], out: any = { path };
  const hand = (await watcherPer.account(t.hand))!.data, cardsA = (await a.X.account(t.cards[a.seat]))!.data, ledA = (await a.W.account(ledgerKey(a.wallet.publicKey)))!.data;
  const flip = (g: Guess): Guess => { const last = g.asserts.at(-1)!; const d = Buffer.from(last.data); d[4] ^= 1; return { name: g.name + ", wrong", asserts: [...g.asserts.slice(0, -1), { ...last, data: d } as any] }; };
  const right: Guess[] = [
    { name: "control: public Hand bytes", asserts: bytesAre(t.hand, 8, hand.slice(8, 17)) },
    { name: "sealed bytes of A's cards", asserts: bytesAre(t.cards[a.seat], 81, cardsA.slice(81, 90)) },
    { name: "A's ledger balance bytes", asserts: bytesAre(ledgerKey(a.wallet.publicKey), 72, ledA.slice(72, 80)) },
  ];
  const results = await run([...right, ...right.map(flip)]);
  out.controls = results;
  out.control_ok = (results["control: public Hand bytes"] ?? 0) > 0 && results["control: public Hand bytes, wrong"] === 0;
  out.sealed_guessable = (results["sealed bytes of A's cards"] ?? 0) > 0 && results["sealed bytes of A's cards, wrong"] === 0;
  out.ledger_guessable = (results["A's ledger balance bytes"] ?? 0) > 0 && results["A's ledger balance bytes, wrong"] === 0;
  // Entropy: nobody can read it, so rebuild A's and B's whole Entropy accounts by right
  // guesses (9 bytes a guess). If every guess runs, the account holds exactly what we
  // assumed, and we can search it here for plaintext cards and salt.
  out.entropy = {};
  for (const p of [a, b]) {
    const expected = Buffer.concat([Buffer.from(accountDisc("Entropy")), t.table.toBuffer(), Buffer.from([p.seat]), Buffer.from(new BigUint64Array([handNumber]).buffer), Buffer.from(p.entropy!)]);
    const chunks: Guess[] = [];
    for (let off = 0; off < expected.length; off += 9) chunks.push({ name: `${p.name} entropy bytes ${off}..${Math.min(off + 9, expected.length)}`, asserts: bytesAre(t.entropy[p.seat], off, expected.subarray(off, off + 9)) });
    const got = await run([...chunks, flip(chunks[chunks.length - 1])]);
    const all = chunks.every((c) => (got[c.name] ?? 0) > 0), wrong = got[flip(chunks[chunks.length - 1]).name];
    out.entropy[p.name] = { chunks: chunks.length, all_right_guesses_ran: all, wrong_guess_ran: wrong, rebuilt: all && wrong === 0 };
    if (all && wrong === 0) (rebuilt[`entropy:s${p.seat}`] = expected);
  }
  out.entropy_guessable = Object.values(out.entropy).every((x: any) => x.rebuilt);
  return out;
}
const rebuilt: Record<string, Uint8Array> = {};
/** Plaintext cards and salt of A and B, at any offset of Table, Hand, HoleCards (read by
 *  their owners: the bots' with the bots' own keys) and the rebuilt Entropy accounts. */
async function plaintextSearch() {
  const where: Record<string, Uint8Array | null> = {};
  const [tbl, hnd] = await watcherPer.accounts([t.table, t.hand]);
  where.table = tbl?.data ?? null;
  where.hand = hnd?.data ?? null;
  if (HAS_SEASON) where.season = (await watcherPer.account(seasonKey))?.data ?? null;
  const owners: Record<number, Per> = {};
  for (const o of obsList) for (let s = 0; s < 4; s++) if (o.key && tableNow!.seats[s].wallet.equals(o.key.publicKey)) owners[s] = o.per;
  for (let s = 0; s < 4; s++) where[`cards:s${s}`] = owners[s] ? (await owners[s].account(t.cards[s]))?.data ?? null : null;
  Object.assign(where, rebuilt);
  const found: Record<string, number> = {};
  for (const h of humans) {
    if (!h.opened) continue;
    const cards = Buffer.from(Int8Array.from(h.opened.cards).buffer), plain = Buffer.concat([cards, h.opened.salt]);
    for (const [k, d] of Object.entries(where)) if (d) {
      const x = Buffer.from(d);
      found[`${h.name} cards+salt in ${k}`] = x.includes(plain) ? 1 : 0;
      found[`${h.name} salt in ${k}`] = x.includes(Buffer.from(h.opened.salt)) ? 1 : 0;
      found[`${h.name} card pair at the sealed offset of ${k}`] = k.startsWith("cards") && x.subarray(81, 83).equals(cards) ? 1 : 0;
    }
  }
  return { searched: Object.fromEntries(Object.entries(where).map(([k, d]) => [k, d ? d.length : "not readable"])), hits: Object.values(found).reduce((x, y) => x + y, 0) };
}

// ---------- base layer ----------
async function baseLayer() {
  const out: any = {};
  const list = [...accts.filter((a) => ["cards", "entropy", "ledger"].includes(a.kind))];
  for (const a of list) {
    const acc = await base.account(a.key);
    const sigs = await base.retry(() => base.connection.getSignaturesForAddress(a.key, { limit: 100 }));
    let validatorSigned = 0;
    for (const s of sigs.slice(0, 25)) {
      const tx = await base.retry(() => base.connection.getTransaction(s.signature, { maxSupportedTransactionVersion: 0 }));
      if (tx?.transaction.message.staticAccountKeys.slice(0, tx.transaction.message.header.numRequiredSignatures).some((k) => k.equals(TEE_VALIDATOR))) validatorSigned++;
    }
    out[a.label] = { owner: acc?.owner.toBase58() ?? null, data_sha256_16: acc ? h16(acc.data) : null, signatures: sigs.length, signed_by_the_validator: validatorSigned };
  }
  return out;
}

// ======================================================================
const zero = loadOrCreateZero();
function loadOrCreateZero() {
  const p = `${DIR}/privacy-zero.json`;
  if (!fs.existsSync(p)) fs.writeFileSync(p, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600, flag: "wx" });
  return keyFile(p);
}
const sol0 = await base.balance(payer.publicKey);
const sponsorKey = load("sponsor");
/** Both in one transaction, so that no hand starts with only one of them. */
async function sitBoth() {
  const T = (await readTable(watcherPer, t)).table;
  const need = humans.filter((p) => !T.seats[p.seat].wallet.equals(p.wallet.publicKey));
  if (need.length) await humans[0].X.send(need.map((p) => ix.sit(p.seat, asSession(p.session.publicKey, p.wallet.publicKey), p.wallet.publicKey, p.seal.publicKey)), need.map((p) => keypairSigner(p.session)));
  for (const p of humans) if ((await readTable(watcherPer, t)).table.seats[p.seat].satOut) await p.player.sitIn(p.seat);
  if (!(await waitFor(async () => { const x = (await readTable(watcherPer, t)).table; return humans.every((p) => x.seats[p.seat].wallet.equals(p.wallet.publicKey)); }, 15_000, 200))) throw new Error("the players did not sit");
}
/** Leaves between hands (or once the hand goes on without this seat). */
async function leaveBoth(asWallet = false) {
  for (const p of humans) {
    const who = asWallet ? new Player(p.W, p.wallet.publicKey, TABLE, QUEUE, p.seal) : p.player;
    const still = async () => (await readTable(watcherPer, t)).table.seats[p.seat].wallet.equals(p.wallet.publicKey);
    if (!(await still())) continue;
    if (!(await waitFor(() => who.leave(p.seat).then(() => true, async () => !(await still())), 120_000, 1000))) throw new Error(`${p.name} could not leave`);
  }
}
const obsNamed = (n: string) => obsList.find((o) => o.name === n)!;
function setObs(name: string, key: Keypair | null, per: Per, note: string) {
  const o = obsList.find((x) => x.name === name);
  if (o) Object.assign(o, { key, per, note });
  else obsList.push({ name, key, per, note });
  ev.observers[name] = note;
}
try {
  if (sol0 < 50_000_000) throw new Error("privacy-payer needs SOL (fund it from the sponsor)");
  ev.per_version = await watcherPer.call("getVersion");
  // Players A and B.
  for (const [name, file, seat] of [["A", "player-a", 0], ["B", "player-b", 1]] as const) {
    const wallet = load(file), W = await observer(wallet), led = (await W.read("PlayerLedger", ledgerKey(wallet.publicKey)))!;
    const h: Human = { name, wallet, session: wallet, seal: SealKey.generate(), W, X: W, player: null as any, seat, sigs: {} };
    if (!isNobody(led.table)) throw new Error(`${name} is seated somewhere; run again after it leaves`);
    await useSession(h, await newSession(h, false));
    humans.push(h);
    // A run sits each player three times. Refill a short ledger with test USDC first, the way
    // a player would (faucet, deposit, credit); only "refilled" is recorded, not the balance.
    const stack = (await readTable(watcherPer, t)).table.limits.stack;
    if (led.available < 3n * stack) {
      const r = await fetch("http://127.0.0.1:8787/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: b58(wallet.publicKey) }) }).catch(() => null);
      const n = nextNonce(), ata = ataKey(wallet.publicKey, mintKey());
      const amount = (await base.tokens(ata)) >= 100n * USDC ? 100n * USDC : 20n * USDC;
      await onPay([custody.deposit(wallet.publicKey, payer.publicKey, mintKey(), amount, n), custody.delegateTicket(wallet.publicKey, payer.publicKey, n)], [wallet]);
      await waitFor(() => watcherPer.account(ticketKey(wallet.publicKey, n)), 30_000);
      await W.send([custody.creditDeposit(wallet.publicKey, n)]);
      (ev.refilled ??= []).push({ player: name, faucet_http: r?.status ?? "unreachable", amount: String(amount) });
    }
  }
  // The empty-ledger wallet the simulation compares against (made once; no deposit).
  if (!(await base.account(ledgerKey(zero.publicKey)))) {
    await onPay([custody.initLedger(zero.publicKey, payer.publicKey, ZERO), custody.delegateLedger(zero.publicKey, payer.publicKey)], [zero]);
    const Z = await observer(zero);
    await waitFor(() => Z.account(ledgerKey(zero.publicKey)), 30_000);
    await Z.send([custody.initLedgerPermission(zero.publicKey)]);
  }
  const A = humans[0], B = humans[1];
  accts = baseAccts();
  ownerPer.set(b58(A.wallet.publicKey), A.W).set(b58(B.wallet.publicKey), B.W).set(b58(bot1.wallet.publicKey), await observer(bot1.wallet)).set(b58(bot2.wallet.publicKey), await observer(bot2.wallet));
  await refresh();
  const noteSeats = () => tableNow?.seats.forEach((x, i) => {
    if (isNobody(x.wallet)) return;
    for (const n of [handNumberNow, handNumberNow + 1n]) for (const k of [x.wallet, x.session]) if (!isNobody(k)) seatHeld.add(`${i}|${n}|${b58(k)}`);
  });
  const hw = watcherPer.watch(t.hand, (d) => { handNumberNow = decode("Hand", d).handNumber; noteSeats(); });
  const tw = watcherPer.watch(t.table, (d) => { tableNow = decode("Table", d); noteSeats(); });
  handNumberNow = (await readTable(watcherPer, t)).hand.handNumber;
  noteSeats();
  tableWatch = () => { hw(); tw(); };
  // As anon and as player A's wallet (a member of its own cards): the deal callback writes
  // every seat's cards, and its logs may be shown only to members.
  const s1 = watchHandLogs(), s2 = watchHandLogs(A.W);
  stopHandLogs = () => { s1(); s2(); };
  ev.accounts = Object.fromEntries(accts.map((a) => [a.label, a.kind]));
  // Observers. Their connections are their own, rate-limited, and never used for play.
  await addObs("anon", null, "1. no login");
  await addObs("stranger", Keypair.generate(), "2. a logged-in stranger, new key each run");
  await addObs("spectator", null, "4. a spectator: no login, its own connection");
  await addObs("A_wallet", A.wallet, "3/11. player A's wallet");
  await addObs("A_session", A.session, "3/11. player A's current session key");
  await addObs("B_wallet", B.wallet, "3/12. player B's wallet");
  await addObs("B_session", B.session, "3/12. player B's current session key");
  await addObs("deployer", deployer, "5/6. the house table's host is the admin (deployer) key, so observers 5 and 6 are one key here");
  await addObs("sponsor", sponsorKey, "7. relayer sponsor key");
  await addObs("faucet", load("faucet"), "7. relayer faucet (mint authority) key");
  await addObs("faucet_payer", load("faucet-payer"), "7. relayer faucet payer key");
  await addObs("bot_operator", load("bot-operator"), "7. bot signer (operator) key. The crank backup holds only a throw-away key, which is a stranger");
  await addObs("bot1_wallet", bot1.wallet, "8. bot 1's wallet, reading bot 2 (and everyone)");
  await addObs("bot1_session", bot1.session, "8. bot 1's session key");
  await addObs("bot2_wallet", bot2.wallet, "8. bot 2's wallet");
  await addObs("bot2_session", bot2.session, "8. bot 2's session key");
  stage = "base layer, before";
  ev.base_before = await baseLayer();
  // Subscriptions for the whole run: the key observers, and the bots reading each other.
  for (const o of obsList) if (KEY.has(o.name) || o.name.startsWith("bot")) subscribe(o, ["anon", "stranger", "spectator", "A_session", "B_session"].includes(o.name));
  await sleep(2000);
  attacker = await Attacker.open();
  ev.attacker_lamports_before = String(await attacker.lamports());

  // ---------- deposit: a ticket on the PER, before and after it is credited ----------
  {
    const w = A.wallet.publicKey, n = nextNonce(), ata = ataKey(w, mintKey());
    const r = await fetch("http://127.0.0.1:8787/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: b58(w) }) }).catch(() => null);
    const dep: any = { faucet_http: r?.status ?? "unreachable", nonce: String(n) };
    const amount = (await base.tokens(ata)) >= 100n * USDC ? 100n * USDC : 20n * USDC;
    dep.amount = String(amount); // a deposit is a public token transfer
    dep.deposit = await onPay([custody.deposit(w, payer.publicKey, mintKey(), amount, n), custody.delegateTicket(w, payer.publicKey, n)], [A.wallet]);
    await waitFor(() => watcherPer.account(ticketKey(w, n)), 30_000);
    accts.push({ label: "ticket:A", key: ticketKey(w, n), kind: "ticket", wallet: w });
    stage = "deposit ticket, not credited";
    await readsCore(stage);
    dep.credit = creditSig = (await A.W.send([custody.creditDeposit(w, n)])).signature;
    stage = "deposit ticket, credited";
    await readsCore(stage);
    ev.deposit = dep;
  }
  // Every observer through every path once, between hands, before anyone sits.
  stage = "between hands, nobody seated (full paths, all observers)";
  await readsFull(stage, obsList);

  // ---------- the hands ----------
  let seatReads: Promise<void> = Promise.resolve();
  for (round = 1; round <= ROUNDS; round++) {
    const plan = PLANS[(round - 1) % PLANS.length];
    if (round === 3) {
      // Observer 10: A's session is replaced through set_session_viewer (not seated now).
      const old = A.session;
      await useSession(A, await newSession(A, false));
      setObs("A_session_replaced", old, throttled(await observer(old)), "10. A's session key after set_session_viewer replaced it");
      setObs("A_session", A.session, throttled(await observer(A.session)), "3/11. player A's current session key");
      stage = "after set_session_viewer replaced A's session";
      await readsCore(stage);
    }
    await sitBoth();
    if (round === 2) {
      // Observer 12: B is the new owner of A's old seat. Before the deal, what is there?
      const before = await B.X.read("HoleCards", t.cards[B.seat]);
      ev.seat_reuse = {
        new_owner: "B", seat: B.seat,
        cards_account_cleared: !!before && before.handNumber === 0n && before.sealed.every((x) => x === 0) && before.ephemeralKey.every((x) => x === 0),
        previous_owner_sealed_bytes_present: !!before && !!prevSealedA && Buffer.from(before.sealed).equals(Buffer.from(prevSealedA)),
        b_can_open_previous_hand: false,
      };
      stage = "seat changed hands, before the deal";
      seatReads = readsQuick(stage);
    }
    const T = (await readTable(watcherPer, t)).table;
    if (isNobody(T.crank)) await A.X.send([ix.ensureCrank(A.session.publicKey, randomBytes(32), null)]).catch((e) => notes.push(`ensure_crank: ${errMsg(e)}`));
    const r = await playRound(plan);
    await seatReads;
    const T2 = (await readTable(watcherPer, t)).table;
    r.seats = T2.seats.map((x, i) => (isNobody(x.wallet) ? "empty" : humans.find((h) => h.seat === i)?.name ?? (x.isBot ? "bot" : "other")));
    r.dealt_in = r.dealt_in_count;
    if (r.plaintext?.hits) { totals.leaked += r.plaintext.hits; leaks.push({ round, what: "plaintext cards or salt found in an account" }); }
    await leaveBoth();
    stage = `after leave (round ${round})`;
    await readsCore(stage);
    r.transactions = await txFetches(r);
    ev.rounds.push(r);
    log("round", round, JSON.stringify({ end: r.end, stages_read: r.stages_read.length, errors: r.errors }));
    if (round === 1) {
      prevSealedA = A.sealed ?? null;
      [A.seat, B.seat] = [B.seat, A.seat]; // observers 11 and 12 in round 2
    }
    for (const p of humans) { p.opened = undefined; p.entropy = undefined; p.sealed = undefined; p.sigs = {}; }
  }

  // ---------- observer 9: revoked (all zeros), then evicted ----------
  {
    await sitBoth();
    await waitFor(async () => (await readTable(watcherPer, t)).table.seats.filter((x) => !isNobody(x.wallet)).length === 4, 60_000, 500);
    const revokedKey = A.session;
    await A.W.send([custody.setSessionViewer(A.wallet.publicKey, ZERO, { keys: t, seat: A.seat })]);
    setObs("A_session_revoked", revokedKey, obsNamed("A_session").per, "9. A's session key after set_session_viewer(all zeros) revoked it, old login");
    setObs("A_session_revoked_new_login", revokedKey, throttled(await observer(revokedKey)), "9. the revoked key, logging in again");
    obsList.splice(obsList.indexOf(obsNamed("A_session")), 1);
    stage = "after revoke (A seated, session all zeros)";
    await readsCore(stage);
    if (process.env.SKIP_EVICT) {
      ev.evict = "not tested (SKIP_EVICT)";
      await leaveBoth(true);
    } else {
      // Neither A nor B submits entropy now: both are sat out after two windows, the bots
      // leave, and the crank backup evicts both seats after the table's 5 minutes.
      const t0 = ms();
      const gone = await waitFor(async () => { const T = (await readTable(watcherPer, t)).table; return humans.every((p) => !T.seats[p.seat].wallet.equals(p.wallet.publicKey)); }, 12 * 60_000, 5000);
      ev.evict = { both_evicted: !!gone, seconds: Math.round((ms() - t0) / 1000) };
      if (!gone) await leaveBoth(true).catch((e) => notes.push(`leave after evict wait: ${errMsg(e)}`));
      stage = "after evict";
      await readsCore(stage);
    }
  }

  // ---------- withdrawal: an open request, then filled and committed ----------
  {
    const w = A.wallet.publicKey, n = nextNonce();
    await onPay([custody.initWithdrawal(w, payer.publicKey, n), custody.delegateWithdrawal(w, payer.publicKey, n)], [A.wallet]);
    await waitFor(() => watcherPer.account(withdrawalKey(w, n)), 30_000);
    accts.push({ label: "withdrawal:A", key: withdrawalKey(w, n), kind: "withdrawal", wallet: w });
    stage = "withdrawal request open";
    await readsCore(stage);
    const have = (await A.W.read("PlayerLedger", ledgerKey(w)))!.available, stranger = obsNamed("stranger");
    const g26 = async (amount: bigint) => {
      const bh = (await stranger.per.call("getLatestBlockhash")).value.blockhash, tx = new Transaction({ feePayer: w, recentBlockhash: bh }).add(custody.requestWithdrawal(w, n, amount));
      const r = await tryCall(() => stranger.per.call("simulateTransaction", [tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"), { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true }]));
      return r === "error" ? "refused" : r.value.err ? gameError(r.value.err).name : "success";
    };
    const exact = await g26(have), more = await g26(have + 1n);
    ev.g26_request_withdrawal_simulation = { exactly_the_balance: exact, one_unit_more: more, answers_a_balance_question: exact !== more, known: "G26" };
    A.sigs.withdraw = (await A.W.send([custody.requestWithdrawal(w, n, 5n * USDC)])).signature;
    await waitFor(async () => (await base.owner(withdrawalKey(w, n)))?.equals(PROGRAM_ID), 60_000, 700);
    ev.withdrawal = { amount: "5000000", request: A.sigs.withdraw, pay: await onPay([custody.payWithdrawal(w, mintKey(), n)]) };
    stage = "withdrawal committed and paid";
    await readsCore(stage);
    ev.custody_transactions = await txFetches({}, true);
  }
  stage = "base layer, after";
  ev.base_after = await baseLayer();
  ev.base_unchanged = Object.keys(ev.base_before).every((k) => ev.base_before[k].data_sha256_16 === ev.base_after[k]?.data_sha256_16 && ev.base_after[k].signed_by_the_validator === 0);
} catch (e) {
  ev.failed = errMsg(e);
  console.error("FAILED", ev.failed);
} finally {
  for (const s of subs) s.ws.close();
  tableWatch?.();
  stopHandLogs?.();
  await leaveBoth(true).catch((e) => notes.push(`final leave: ${errMsg(e)}`));
  ev.season = await checkSeason().catch((e) => ({ pass: false, error: errMsg(e) }));
  stopTally();
  if (attacker) ev.attack_clean_up = await attacker.cleanUp();
  ev.subscription_notifications = subCounts;
  ev.subscription_controls = subControl;
  ev.matrix = matrix;
  ev.totals = totals;
  ev.leaks = leaks;
  ev.control_failures = controlFailures.slice(0, 50);
  ev.control_failure_count = controlFailures.length;
  ev.notes = notes;
  ev.sol = { privacy_payer_spent_lamports: sol0 - (await base.balance(payer.publicKey)) };
  ev.pass = !ev.failed && (!HAS_SEASON || ev.season?.pass === true) && totals.leaked === 0 && totals.control_failed === 0 && ev.rounds.length === ROUNDS && ev.base_unchanged === true && ev.attack_clean_up?.hydra_cranks_left === 0 && !ev.attack_clean_up?.counter_moving;
  const path = `${ROOT}evidence/devnet/privacy.json`;
  const all = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, "utf8")) : { note: "Phase 9 privacy suite (tests/devnet/privacy.ts). Results only: N nothing, R readable, E error (not tested), O oracle, M metadata (a notification, lamports or a signature list without contents). No payloads.", runs: [] };
  all.runs.push(ev);
  fs.writeFileSync(path, JSON.stringify(all, null, 1) + "\n");
  log("pass:", ev.pass, JSON.stringify(totals));
  process.exit(0);
}
void appendRun; void STATE; void deployer;
