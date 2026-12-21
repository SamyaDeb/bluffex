// RPC access to the PER and to base. Nothing here logs or stores a token.
import { Connection, type Keypair, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import bs58 from "bs58";
import { type Accounts, decode, decodeClock } from "./accounts.ts";
import { CLOCK } from "./addresses.ts";
import { getAuthToken, type AuthToken } from "./auth.ts";
import { gameError, GameError, NotSeenError, RpcError } from "./errors.ts";
import { fromBase64, sleep, toBase64 } from "./util.ts";

/** A browser wallet or a key pair. The caller decides where the key lives. */
export interface TxSigner {
  publicKey: PublicKey;
  signTransaction(tx: Transaction): Promise<Transaction>;
  signMessage(message: Uint8Array): Promise<Uint8Array>;
}
export function keypairSigner(k: Keypair): TxSigner {
  return {
    publicKey: k.publicKey,
    async signTransaction(tx) {
      tx.partialSign(k);
      return tx;
    },
    signMessage: async (m) => ed25519.sign(m, k.secretKey.slice(0, 32)),
  };
}

export interface AccountRead { data: Uint8Array; owner: PublicKey; lamports: bigint; slot: number }
/** A failed read proves nothing about privacy, so it is never "nothing". */
export type Access = "readable" | "nothing" | "error";
export interface Landed { signature: string; slot: number; ms: number }

/** One identity's view of the PER. Without a signer it sees only public accounts. */
export class Per {
  private token: AuthToken | null = null;
  private readonly sockets = new Set<WebSocket>();
  private constructor(readonly url: string, readonly signer: TxSigner | null) {}

  static async connect(url: string, signer: TxSigner | null): Promise<Per> {
    const per = new Per(url.replace(/\/$/, ""), signer);
    await per.renew();
    return per;
  }
  /** Gets a fresh token and reconnects the open subscriptions with it. */
  async renew(): Promise<void> {
    if (!this.signer) return;
    this.token = await getAuthToken(this.url, this.signer);
    for (const s of this.sockets) s.close();
  }
  /** Milliseconds since the epoch; null if this view needs no token. */
  get tokenExpiresAt(): number | null {
    return this.token?.expiresAt ?? null;
  }
  private get query() {
    return this.token ? `?token=${this.token.token}` : "";
  }

  async call<T = any>(method: string, params: unknown[] = []): Promise<T> {
    let last = "no answer";
    for (let i = 0; i < 8; i++) {
      if (i) await sleep(250 * i);
      let r: Response;
      try {
        r = await fetch(this.url + this.query, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(10_000) });
      } catch {
        last = "unreachable"; // the real error may contain the URL, and so the token
        continue;
      }
      if (r.status === 429 || r.status >= 500) {
        last = `HTTP ${r.status}`;
        continue;
      }
      const j = (await r.json().catch(() => null)) as { result?: T; error?: { code?: number; message?: string } } | null;
      if (j?.error) throw new RpcError(`${method}: ${String(j.error.message).slice(0, 160)}`, j.error.code);
      if (!j || !("result" in j)) throw new RpcError(`${method}: HTTP ${r.status} without a result`);
      return j.result as T;
    }
    throw new RpcError(`${method}: ${last}`);
  }

  private static parse(v: any, slot: number): AccountRead | null {
    return v === null ? null : { data: fromBase64(v.data[0]), owner: new PublicKey(v.owner), lamports: BigInt(v.lamports), slot };
  }
  /** Null if the account does not exist, or this identity may not read it. */
  async account(key: PublicKey): Promise<AccountRead | null> {
    const r = await this.call("getAccountInfo", [key.toBase58(), { encoding: "base64", commitment: "processed" }]);
    return Per.parse(r.value, r.context.slot);
  }
  /** All from the same moment. */
  async accounts(keys: PublicKey[]): Promise<(AccountRead | null)[]> {
    const r = await this.call("getMultipleAccounts", [keys.map((k) => k.toBase58()), { encoding: "base64", commitment: "processed" }]);
    return r.value.map((v: any) => Per.parse(v, r.context.slot));
  }
  async read<K extends keyof Accounts>(type: K, key: PublicKey): Promise<Accounts[K] | null> {
    const a = await this.account(key);
    return a && a.data.length ? decode(type, a.data) : null;
  }
  /** For privacy checks. */
  async access(key: PublicKey): Promise<Access> {
    try {
      return (await this.account(key)) === null ? "nothing" : "readable";
    } catch {
      return "error";
    }
  }
  async programAccounts(program: PublicKey, discriminator: Uint8Array): Promise<{ key: PublicKey; data: Uint8Array }[]> {
    const r = await this.call<any[]>("getProgramAccounts", [program.toBase58(), { encoding: "base64", commitment: "processed", filters: [{ memcmp: { offset: 0, bytes: bs58.encode(discriminator) } }] }]);
    return r.map((a) => ({ key: new PublicKey(a.pubkey), data: fromBase64(a.account.data[0]) }));
  }

  /** The PER charges no fees, so the first signer pays without holding SOL. */
  async send(instructions: TransactionInstruction[], signers: TxSigner[] = this.signer ? [this.signer] : []): Promise<Landed> {
    const { blockhash } = (await this.call("getLatestBlockhash", [{ commitment: "confirmed" }])).value;
    let tx = new Transaction({ feePayer: signers[0].publicKey, recentBlockhash: blockhash }).add(...instructions);
    for (const s of signers) tx = await s.signTransaction(tx);
    return this.submit(tx);
  }
  /** Sends a fully signed transaction and waits until it has landed. Sending the same one again is harmless. */
  async submit(tx: Transaction, timeoutMs = 15_000): Promise<Landed> {
    const signature = bs58.encode(tx.signature!), wire = toBase64(tx.serialize()), start = Date.now();
    await this.call("sendTransaction", [wire, { encoding: "base64", skipPreflight: true }]);
    while (Date.now() - start < timeoutMs) {
      const s = (await this.call("getSignatureStatuses", [[signature]])).value[0];
      if (s?.err) throw gameError(s.err, signature);
      if (s) return { signature, slot: s.slot, ms: Date.now() - start };
      await sleep(40);
    }
    throw new NotSeenError(signature);
  }

  /** A plain WebSocket with this identity's login, for tests that subscribe by hand. The
   *  URL holds the token: never log it. */
  socket(): WebSocket {
    return new WebSocket(this.url.replace(/^http/, "ws") + this.query);
  }

  /** Account updates over WebSocket. Reconnects by itself, and after each (re)connection
   *  delivers the current state first, so no change is lost for good. */
  watch(key: PublicKey, on: (data: Uint8Array, slot: number) => void): () => void {
    let closed = false, socket: WebSocket | null = null, seen = -1;
    const deliver = (data: Uint8Array, slot: number) => {
      if (closed || slot < seen) return;
      seen = slot;
      on(data, slot);
    };
    const open = () => {
      if (closed) return;
      let heard = Date.now();
      const s = new WebSocket(this.url.replace(/^http/, "ws") + this.query);
      socket = s;
      this.sockets.add(s);
      const alive = setInterval(() => {
        // Some proxies drop a silent connection without telling anyone.
        if (Date.now() - heard > 30_000) s.close();
        else if (s.readyState === 1) s.send(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "getHealth" }));
      }, 10_000);
      s.onopen = () => {
        s.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "accountSubscribe", params: [key.toBase58(), { encoding: "base64", commitment: "processed" }] }));
      };
      s.onmessage = (e) => {
        heard = Date.now();
        const j = JSON.parse(String(e.data));
        if (j.id === 1) this.account(key).then((a) => a && deliver(a.data, a.slot), () => {});
        const r = j.params?.result;
        if (r?.value?.data?.[0]) deliver(fromBase64(r.value.data[0]), r.context.slot);
      };
      s.onclose = () => {
        clearInterval(alive);
        this.sockets.delete(s);
        if (!closed) setTimeout(open, 300);
      };
      s.onerror = () => s.close();
    };
    open();
    return () => {
      closed = true;
      socket?.close();
    };
  }
}

/** Base-layer sending with patience for the public RPC. */
export class Base {
  readonly connection: Connection;
  constructor(url: string) {
    this.connection = new Connection(url, { commitment: "confirmed", disableRetryOnRateLimit: true });
  }
  async retry<T>(f: () => Promise<T>): Promise<T> {
    for (let i = 0; ; i++)
      try {
        return await f();
      } catch (e) {
        if (i >= 8 || !/429|Too many|fetch failed|timed? ?out|503|502|ECONN/i.test(String(e))) throw e;
        await sleep(1500 + 700 * i);
      }
  }
  async account(key: PublicKey): Promise<AccountRead | null> {
    const r = await this.retry(() => this.connection.getAccountInfoAndContext(key));
    return r.value && { data: Uint8Array.from(r.value.data), owner: r.value.owner, lamports: BigInt(r.value.lamports), slot: r.context.slot };
  }
  owner = async (key: PublicKey) => (await this.account(key))?.owner ?? null;
  balance = (key: PublicKey) => this.retry(() => this.connection.getBalance(key));
  tokens = async (account: PublicKey) => BigInt((await this.retry(() => this.connection.getTokenAccountBalance(account))).value.amount);

  async send(instructions: TransactionInstruction[], signers: TxSigner[]): Promise<string> {
    const { blockhash, lastValidBlockHeight } = await this.retry(() => this.connection.getLatestBlockhash());
    let tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...instructions);
    for (const s of signers) tx = await s.signTransaction(tx);
    return this.submit(tx);
  }
  /** Sends the same signed transaction until it is confirmed or its blockhash is too old. */
  async submit(tx: Transaction): Promise<string> {
    const signature = bs58.encode(tx.signature!), wire = tx.serialize(), end = Date.now() + 90_000;
    for (let i = 0; Date.now() < end; i++) {
      if (i % 4 === 0)
        try {
          await this.retry(() => this.connection.sendRawTransaction(wire, { skipPreflight: i > 0, maxRetries: 3 }));
        } catch (e) {
          if (i === 0 && !/already been processed/i.test(String(e))) throw baseError(e, signature);
        }
      await sleep(1200);
      const s = await this.retry(() => this.connection.getSignatureStatuses([signature])).then((r) => r.value[0], () => null);
      if (s?.err) throw gameError(s.err, signature);
      if (s && s.confirmationStatus !== "processed") return signature;
    }
    throw new NotSeenError(signature);
  }
}
/** A refused preflight names the program's error code only in its text. */
function baseError(e: unknown, signature: string): Error {
  const code = /custom program error: 0x([0-9a-f]+)/i.exec(String(e))?.[1];
  return code ? gameError({ InstructionError: [0, { Custom: parseInt(code, 16) }] }, signature) : e instanceof GameError ? e : new RpcError(String((e as Error)?.message ?? e).slice(0, 300));
}

/** Chain time minus this machine's, in ms. The chain's clock shows whole seconds, so this
 *  waits for a tick; it takes up to about a second. */
export async function clockOffset(per: Per): Promise<number> {
  const read = async () => decodeClock((await per.account(CLOCK))!.data).unixTimestamp, first = await read();
  for (let i = 0; i < 60; i++) {
    const sent = Date.now(), now = await read();
    if (now !== first) return Math.round(now * 1000 - (sent + Date.now()) / 2);
  }
  throw new RpcError("the PER's clock stands still");
}
