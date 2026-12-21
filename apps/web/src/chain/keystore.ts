// The player's keys live in this browser only (doc 06): the burner wallet, the session key
// and the sealing key. They are kept in IndexedDB so a reload restores the seat; without
// the sealing key the player could not open the hand they are in. Nothing here is logged
// or sent anywhere. A wallet is never deleted: a replaced one may still hold test USDC.
import { Keypair, PublicKey } from "@solana/web3.js";
import { SealKey } from "@bluffex/protocol";

export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export function memoryKV(): KV {
  const m = new Map<string, unknown>();
  return { get: async (k) => structuredClone(m.get(k)) as never, set: async (k, v) => void m.set(k, structuredClone(v)), delete: async (k) => void m.delete(k) };
}

/** One object store in IndexedDB. Values are stored with structured clone, never as text. */
export function indexedKV(db = "bluffex", store = "keys"): KV {
  let opened: Promise<IDBDatabase> | null = null;
  const open = () =>
    (opened ??= new Promise((ok, no) => {
      const r = indexedDB.open(db, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(store);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(new Error("this browser's storage is not available"));
    }));
  const run = <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T> =>
    open().then((d) => new Promise<T>((ok, no) => {
      const tx = d.transaction(store, mode), r = f(tx.objectStore(store));
      tx.oncomplete = () => ok(r.result as T);
      tx.onerror = () => no(new Error("this browser's storage refused the write"));
    }));
  return { get: (k) => run("readonly", (s) => s.get(k)), set: (k, v) => run("readwrite", (s) => s.put(v, k)), delete: (k) => run("readwrite", (s) => s.delete(k)) };
}

export interface StoredSession { secret: Uint8Array; validUntil: number }

export class Keystore {
  constructor(private readonly kv: KV) {}

  async hasWallet(): Promise<boolean> {
    return (await this.kv.get("wallet")) !== undefined;
  }
  /** The burner wallet; made on first use. */
  async wallet(): Promise<Keypair> {
    const s = await this.kv.get<Uint8Array>("wallet");
    if (s) return Keypair.fromSecretKey(s);
    const k = Keypair.generate();
    await this.kv.set("wallet", k.secretKey);
    return k;
  }
  /** A new burner (G25, a blocked ledger). The old one is kept, in case it holds tokens. */
  async replaceWallet(): Promise<Keypair> {
    const old = await this.kv.get<Uint8Array>("wallet");
    if (old) await this.kv.set("retired", [...((await this.kv.get<Uint8Array[]>("retired")) ?? []), old]);
    const k = Keypair.generate();
    await this.kv.set("wallet", k.secretKey);
    return k;
  }
  async retired(): Promise<PublicKey[]> {
    return ((await this.kv.get<Uint8Array[]>("retired")) ?? []).map((s) => Keypair.fromSecretKey(s).publicKey);
  }
  /** "Save my key": the wallet in the Solana CLI's file format. Only for the player's own download. */
  async exportWallet(): Promise<string> {
    return JSON.stringify([...(await this.wallet()).secretKey]);
  }

  /** One sealing key per wallet, kept for good: a seat registers it when it sits. */
  async seal(wallet: PublicKey): Promise<SealKey> {
    const name = `seal:${wallet.toBase58()}`, s = await this.kv.get<Uint8Array>(name);
    if (s) return SealKey.fromSecret(s);
    const k = SealKey.generate();
    await this.kv.set(name, k.exportSecret());
    return k;
  }

  /** The session key the ledger knows, and when its token ends. */
  async session(wallet: PublicKey, which: "current" | "next" = "current"): Promise<{ key: Keypair; validUntil: number } | null> {
    const s = await this.kv.get<StoredSession>(`session:${which}:${wallet.toBase58()}`);
    return s ? { key: Keypair.fromSecretKey(s.secret), validUntil: s.validUntil } : null;
  }
  /** A new key is saved as "next" before its token is made, so a reload in between loses nothing. */
  async saveSession(wallet: PublicKey, key: Keypair, validUntil: number, which: "current" | "next" = "current") {
    await this.kv.set(`session:${which}:${wallet.toBase58()}`, { secret: key.secretKey, validUntil } satisfies StoredSession);
  }
  /** Logout: this browser keeps no session key for the wallet (current or next). */
  async dropSessions(wallet: PublicKey) {
    for (const which of ["current", "next"]) await this.kv.delete(`session:${which}:${wallet.toBase58()}`);
  }
  async promoteSession(wallet: PublicKey) {
    const next = await this.kv.get<StoredSession>(`session:next:${wallet.toBase58()}`);
    if (next) await this.kv.set(`session:current:${wallet.toBase58()}`, next);
  }
}
