import { sha256 as noble } from "@noble/hashes/sha2.js";
import { PublicKey } from "@solana/web3.js";
import { Buffer } from "buffer"; // Node's own, or the npm package in a browser

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const concat = (...parts: Uint8Array[]): Uint8Array => Uint8Array.from(parts.flatMap((p) => [...p]));
export const sha256 = (...parts: Uint8Array[]): Uint8Array => noble(concat(...parts));
export const ascii = (s: string): Uint8Array => new TextEncoder().encode(s);
export const equalBytes = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((x, i) => x === b[i]);
export const randomBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));
export const toBase64 = (b: Uint8Array): string => Buffer.from(b).toString("base64");
export const fromBase64 = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, "base64"));
export const sum = (xs: bigint[]): bigint => xs.reduce((a, b) => a + b, 0n);
/** The program writes all zeros for "nobody". */
export const isNobody = (key: PublicKey) => key.equals(PublicKey.default);

function le64(write: (v: DataView) => void): Uint8Array {
  const b = new Uint8Array(8);
  write(new DataView(b.buffer));
  return b;
}
export const u64 = (n: bigint) => le64((v) => v.setBigUint64(0, n, true));
export const i64 = (n: bigint) => le64((v) => v.setBigInt64(0, n, true));
export const readU64 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getBigUint64(at, true);
export const readI64 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getBigInt64(at, true);

/** Polls until `f` returns something truthy. A failed try counts as "not yet". */
export async function waitFor<T>(f: () => Promise<T | null | undefined | false>, timeoutMs: number, everyMs = 250): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  do {
    try {
      const v = await f();
      if (v) return v;
    } catch {}
    await sleep(everyMs);
  } while (Date.now() < end);
  return null;
}
