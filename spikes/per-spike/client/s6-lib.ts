// Shared pieces of the S6/S7 run: connections, raw RPC, the private-byte search and
// the table's accounts. Private bytes live in memory only and are never printed.

import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, SystemProgram, SYSVAR_SLOT_HASHES_PUBKEY, Transaction, TransactionInstruction } from "@solana/web3.js";
import {
  getAuthToken, permissionPdaFromAccount, delegationRecordPdaFromDelegatedAccount, delegationMetadataPdaFromDelegatedAccount,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram, PERMISSION_PROGRAM_ID, MAGIC_PROGRAM_ID, EPHEMERAL_VAULT_ID,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

export const BASE_URL = "https://api.devnet.solana.com";
export const TEE_URL = "https://devnet-tee.magicblock.app";
export const TEE_WS = "wss://devnet-tee.magicblock.app";
export const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
export const HYDRA = new PublicKey("eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf");
export const VRF = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
export const QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
export const FEED = new PublicKey("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");
export const IX_SYSVAR = new PublicKey("Sysvar1nstructions1111111111111111111111111");
export const FLAGS = 2 | 4 | 8; // logs, balances, message: the S3 member flags
export const STATE = { WAITING: 0, SEEDING: 1, DEALING: 2, DEALT: 3, WINDOW: 4 } as const;

const here = path.dirname(new URL(import.meta.url).pathname);
export const EVIDENCE = path.join(here, "../../../evidence/devnet/spikes-s6-s7.json");
const keyDir = path.join(os.homedir(), ".config/solana/market-holdem/spike");
const load = (n: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(keyDir, n + ".json"), "utf8"))));
export const owner = load("owner"), stranger = load("stranger");
const statePath = path.join(keyDir, "s6-state.json"); // public values only, outside the repo
export const state: { id?: string; cranks: string[] } = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : { cranks: [] };
export const saveState = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 2));

export const idl = JSON.parse(fs.readFileSync(path.join(here, "../target/idl/per_spike.json"), "utf8"));
export const PROGRAM = new PublicKey(idl.address);
export const base = new Connection(BASE_URL, "confirmed");
export const coder = new anchor.BorshCoder(idl);
export const m = new anchor.Program(idl, new anchor.AnchorProvider(base, new anchor.Wallet(owner), {})).methods as any;

export const ms = () => Number(process.hrtime.bigint() / 1_000_000n);
export const sleep = (t: number) => new Promise((r) => setTimeout(r, t));
export const log = (...a: any[]) => console.log("[s6s7]", ...a);
export const errMsg = (e: any) => String(e?.message ?? e).slice(0, 160);
export const sha = (...b: Uint8Array[]) => { const h = createHash("sha256"); for (const x of b) h.update(x); return h.digest(); };
export const pct = (v: number[], p: number) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] : null; };
export const summary = (v: number[]) => ({ n: v.length, p50: pct(v, 0.5), p95: pct(v, 0.95), max: v.length ? Math.max(...v) : null });
export async function waitFor<T>(f: () => Promise<T | null | undefined | false>, timeout: number, every = 200): Promise<T | null> {
  const end = ms() + timeout;
  while (ms() < end) { try { const v = await f(); if (v) return v as T; } catch {} await sleep(every); }
  return null;
}

// ---------- accounts ----------
const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
const pda = (...s: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(s, PROGRAM)[0];
export const ID = BigInt((state.id ??= "1"));
export const table = pda(Buffer.from("s6_table"), owner.publicKey.toBuffer(), u64(ID));
const sub = (n: string, seat?: number) => pda(Buffer.from(n), table.toBuffer(), ...(seat === undefined ? [] : [Buffer.from([seat])]));
export const hand = sub("s6_hand"), house = sub("s6_house"), deck = sub("s6_deck");
export const cards = [0, 1, 2, 3].map((s) => sub("s6_cards", s)), entropy = [0, 1, 2, 3].map((s) => sub("s6_entropy", s));
export const identity = pda(Buffer.from("identity"));
export const advanceAccounts = {
  table, hand, house, deck, cards0: cards[0], cards1: cards[1], cards2: cards[2], cards3: cards[3],
  entropy0: entropy[0], entropy1: entropy[1], entropy2: entropy[2], entropy3: entropy[3],
  feed: FEED, instructionsSysvar: IX_SYSVAR, programIdentity: identity, oracleQueue: QUEUE, vrfProgram: VRF,
  slotHashes: SYSVAR_SLOT_HASHES_PUBKEY, systemProgram: SystemProgram.programId,
};
const permAccounts = { permissionProgram: PERMISSION_PROGRAM_ID, ephemeralVault: EPHEMERAL_VAULT_ID, magicProgram: MAGIC_PROGRAM_ID };
const crankAccounts = { vault: EPHEMERAL_VAULT_ID, magicProgram: MAGIC_PROGRAM_ID, hydraProgram: HYDRA };
export const crankPda = (seed: Uint8Array) => PublicKey.findProgramAddressSync([Buffer.from("crank"), table.toBuffer(), seed], HYDRA)[0];
const bn = (n: number | bigint) => new anchor.BN(n.toString());

export const ix = {
  initTable: (): Promise<TransactionInstruction> => m.s6InitTable(bn(ID)).accountsPartial({ authority: owner.publicKey, table, hand, house, deck }).instruction(),
  initSeat: (s: number) => m.s6InitSeat(s).accountsPartial({ authority: owner.publicKey, table, cards: cards[s], entropy: entropy[s] }).instruction(),
  delegate: (kind: string, s: number, target: PublicKey) => m.s6Delegate(bn(ID), { [kind]: {} }, s).accountsPartial({
    authority: owner.publicKey, target, bufferTarget: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(target, PROGRAM),
    delegationRecordTarget: delegationRecordPdaFromDelegatedAccount(target), delegationMetadataTarget: delegationMetadataPdaFromDelegatedAccount(target),
  }).remainingAccounts([{ pubkey: TEE_VALIDATOR, isSigner: false, isWritable: false }]).instruction(),
  initPermission: (kind: string, s: number, target: PublicKey) => m.s6InitPermission({ [kind]: {} }, s).accountsPartial({ signer: owner.publicKey, table, target, permission: permissionPdaFromAccount(target), ...permAccounts }).instruction(),
  setSeat: (s: number, player: PublicKey | null, flags = FLAGS) => m.s6SetSeat(player, flags).accountsPartial({ authority: owner.publicKey, table, hand, cards: cards[s], permission: permissionPdaFromAccount(cards[s]), ...permAccounts }).instruction(),
  setRun: (deals: number, captures: number, hold: number) => m.s6SetRun(deals, captures, hold).accountsPartial({ authority: owner.publicKey, table, house }).instruction(),
  submit: (player: PublicKey, s: number, bytes: Uint8Array) => m.s6SubmitEntropy([...bytes]).accountsPartial({ player, table, hand, entropy: entropy[s] }).instruction(),
  advance: () => m.s6Advance().accountsPartial(advanceAccounts).instruction(),
  schedule: (seed: Uint8Array, interval: number, remaining: number, cu: number) => m.s7Schedule([...seed], bn(interval), bn(remaining), cu).accountsPartial({ authority: owner.publicKey, advance: advanceAccounts, crank: crankPda(seed), ...crankAccounts }).instruction(),
  cancel: (crank: PublicKey) => m.s7Cancel().accountsPartial({ authority: owner.publicKey, table, crank, ...crankAccounts }).instruction(),
  note: (player: PublicKey, bytes: Uint8Array) => m.s6PublicNote([...bytes]).accountsPartial({ player, table, house }).instruction(),
  probe: (signer: PublicKey, target: PublicKey, offset: number, bytes: Uint8Array) => m.s6ReadProbe(offset, bytes.length, [...sha(bytes)]).accountsPartial({ signer, target, house }).instruction(),
};

// ---------- observers and raw RPC ----------
export type Obs = { name: string; kp: Keypair | null; url: string; ws: string; conn: Connection };
export async function observer(name: string, kp: Keypair | null): Promise<Obs> {
  let q = "";
  if (kp) q = `?token=${(await getAuthToken(TEE_URL, kp.publicKey, async (x) => nacl.sign.detached(x, kp.secretKey))).token}`;
  const url = TEE_URL + q, ws = TEE_WS + q;
  return { name, kp, url, ws, conn: new Connection(url, { commitment: "confirmed", wsEndpoint: ws }) };
}
/** The untouched response body, so nothing is dropped by a client-side decoder. */
export async function raw(o: Obs, method: string, params: any[]): Promise<string> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(o.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const t = await r.text();
      if (r.status !== 429 || i > 4) return t;
    } catch (e) { if (i > 4) throw e; }
    await sleep(300 * (i + 1));
  }
}
export const rawJson = async (o: Obs, method: string, params: any[]) => { const t = await raw(o, method, params); try { return JSON.parse(t); } catch { return { error: t.slice(0, 80) }; } };
export async function read<T = any>(o: Obs, type: string, key: PublicKey): Promise<T | null> {
  const v = (await rawJson(o, "getAccountInfo", [key.toBase58(), { encoding: "base64", commitment: "processed" }])).result?.value;
  return v ? coder.accounts.decode(type, Buffer.from(v.data[0], "base64")) : null;
}

const blockhash: Record<string, { v: string; t: number }> = {};
export async function sign(o: Obs, ixs: TransactionInstruction[], kp = o.kp!): Promise<{ tx: Transaction; sig: string; wire: string }> {
  const c = blockhash[o.name];
  if (!c || ms() - c.t > 5_000) blockhash[o.name] = { v: (await rawJson(o, "getLatestBlockhash", [{ commitment: "confirmed" }])).result.value.blockhash, t: ms() };
  const tx = new Transaction().add(...ixs);
  tx.feePayer = kp.publicKey; tx.recentBlockhash = blockhash[o.name].v; tx.sign(kp);
  return { tx, sig: bs58.encode(tx.signature!), wire: tx.serialize().toString("base64") };
}
export const submitWire = (o: Obs, wire: string) => raw(o, "sendTransaction", [wire, { encoding: "base64", skipPreflight: true }]);
/** Send to the PER and wait until it lands. */
export async function per(o: Obs, ixs: TransactionInstruction[]): Promise<string> {
  blockhash[o.name] = undefined as any;
  const { sig, wire } = await sign(o, ixs);
  const sent = JSON.parse(await submitWire(o, wire));
  if (sent.error) throw new Error("send refused: " + JSON.stringify(sent.error).slice(0, 140));
  const st = await waitFor(async () => (await rawJson(o, "getSignatureStatuses", [[sig]])).result?.value?.[0], 15_000, 100);
  if (!st) throw new Error("not confirmed " + sig);
  if ((st as any).err) throw new Error("failed " + JSON.stringify((st as any).err) + " " + sig);
  return sig;
}
export async function onBase(ixs: TransactionInstruction[]): Promise<string> {
  const tx = new Transaction().add(...ixs);
  for (let i = 0; ; i++) {
    try {
      const { blockhash: bh, lastValidBlockHeight } = await base.getLatestBlockhash();
      tx.feePayer = owner.publicKey; tx.recentBlockhash = bh; tx.sign(owner);
      const sig = await base.sendRawTransaction(tx.serialize());
      const r = await base.confirmTransaction({ signature: sig, blockhash: bh, lastValidBlockHeight });
      if (r.value.err) throw new Error("base tx failed " + JSON.stringify(r.value.err));
      return sig;
    } catch (e) { if (i >= 3 || !/429|block height|fetch failed/i.test(errMsg(e))) throw e; await sleep(3000 * (i + 1)); }
  }
}

/** Raw WebSocket subscriptions; keeps every message as text. */
export class Tap {
  messages: string[] = []; acks: Record<number, string> = {}; private s!: WebSocket; private n = 0;
  static async open(o: Obs): Promise<Tap> {
    const t = new Tap(); t.s = new WebSocket(o.ws);
    t.s.onmessage = (e) => { const d = String(e.data); t.messages.push(d); try { const j = JSON.parse(d); if (j.id) t.acks[j.id] = j.error ? "refused" : "accepted"; } catch {} };
    await new Promise<void>((ok, no) => { t.s.onopen = () => ok(); t.s.onerror = () => no(new Error("websocket refused")); });
    return t;
  }
  sub(method: string, params: any[]) { const id = ++this.n; this.s.send(JSON.stringify({ jsonrpc: "2.0", id, method, params })); return id; }
  close() { this.s.close(); }
}

// ---------- the search ----------
const B58 = /^[1-9A-HJ-NP-Za-km-z]{8,4000}$/, B64 = /^[A-Za-z0-9+/_-]{8,}={0,2}$/, HEX = /^(0x)?([0-9a-fA-F]{2}){4,}$/;
const ZSTD = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
/** Looks for byte strings in a response: decodes every string as base58, base64 (and
 *  zstd inside it) and hex, every array of numbers, and the raw text as a last resort. */
export class Needles {
  private list: { name: string; bytes: Buffer; texts: string[] }[] = [];
  add(name: string, b: Uint8Array) {
    if (b.length < 16) throw new Error("needle too short to be meaningful: " + name);
    const bytes = Buffer.from(b), b64 = [0, 1, 2].map((pad) => {
      const s = Buffer.concat([Buffer.alloc(pad), bytes]).toString("base64").replace(/=+$/, "");
      return s.slice(pad ? pad + 1 : 0, -1); // drop characters that mix in neighbouring bytes
    });
    const nums = [...bytes].join(","), signed = [...new Int8Array(bytes)].join(",");
    this.list.push({ name, bytes, texts: [bs58.encode(bytes), bytes.toString("hex"), ...b64, nums, signed] });
  }
  get size() { return this.list.length; }
  scan(text: string): string[] {
    const blobs: Buffer[] = [];
    const str = (s: string) => {
      for (const w of s.split(/[\s"',:\[\]{}()]+/)) {
        if (w.length < 8) continue;
        if (HEX.test(w)) blobs.push(Buffer.from(w.replace(/^0x/, ""), "hex"));
        if (w.length < 4000 && B58.test(w)) try { blobs.push(Buffer.from(bs58.decode(w))); } catch {}
        if (B64.test(w)) {
          const b = Buffer.from(w, "base64"); blobs.push(b);
          if (b.subarray(0, 4).equals(ZSTD)) try { blobs.push((zlib as any).zstdDecompressSync(b)); } catch {}
        }
      }
    };
    const walk = (v: any) => {
      if (typeof v === "string") str(v);
      else if (Array.isArray(v)) { if (v.length >= 8 && v.every((x) => Number.isInteger(x) && x >= -128 && x < 256)) blobs.push(Buffer.from(v.map((x) => x & 255))); else v.forEach(walk); }
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    try { walk(JSON.parse(text)); } catch { str(text); }
    const lower = text.toLowerCase(), flat = text.replace(/\s+/g, "");
    return this.list.filter((n) => blobs.some((b) => b.includes(n.bytes)) || n.texts.some((t, i) => (i === 1 ? lower.includes(t) : flat.includes(t)))).map((n) => n.name);
  }
}

// ---------- doc 03 in TypeScript, written from the doc and not from the Rust code ----------
export function recompute(vrf: Uint8Array, ent: (Uint8Array | null)[], handNumber: bigint, button: number) {
  const seed = sha(vrf, ...ent.filter((e): e is Uint8Array => !!e), table.toBuffer(), u64(handNumber));
  const order: number[] = []; for (let v = 1; v <= 5; v++) order.push(v, v, -v, -v);
  let k = 0, buf: number[] = [];
  const next = () => { if (!buf.length) { const c = Buffer.alloc(4); c.writeUInt32LE(k++); buf = [...sha(seed, c)]; } return buf.shift()!; };
  for (let i = 19; i >= 1; i--) { const n = i + 1, lim = Math.floor(256 / n) * n; let b = next(); while (b >= lim) b = next(); const j = b % n; [order[i], order[j]] = [order[j], order[i]]; }
  const seats = [1, 2, 3, 4].map((d) => (button + d) % 4).filter((s) => ent[s]);
  const dealt: Record<number, number[]> = {}; seats.forEach((s, i) => { dealt[s] = [order[i], order[i + seats.length]]; });
  const deckBytes = Buffer.from(order.map((c) => c & 255));
  return { seed, deckBytes, dealt, commitment: sha(deckBytes, seed) };
}
