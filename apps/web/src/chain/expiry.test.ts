import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { retireExpiredSession, type ExpiryDeps } from "./expiry";

const NOW = 1_000_000;

function world(opts: { stored: { key: PublicKey; validUntil: number }[]; tokens?: Map<string, number>; reader?: PublicKey | null; seated?: boolean; clearFails?: boolean }) {
  const calls: string[] = [];
  const d: ExpiryDeps = {
    ledger: async () => (opts.reader === null ? null : { session: opts.reader ?? PublicKey.default, seated: !!opts.seated }),
    stored: async () => opts.stored,
    tokenValidUntil: async (k) => opts.tokens?.get(k.toBase58()) ?? 0,
    clear: async () => {
      calls.push("clear");
      if (opts.clearFails) throw new Error("PER unreachable");
    },
    drop: async () => void calls.push("drop"),
    now: () => NOW,
  };
  return { d, calls };
}

describe("F1: an expired session is cleared when the app opens", () => {
  it("clears the expired reader on the chain first, then forgets it here", async () => {
    const k = Keypair.generate().publicKey;
    const { d, calls } = world({ stored: [{ key: k, validUntil: NOW - 10 }], tokens: new Map([[k.toBase58(), NOW - 10]]), reader: k });
    expect(await retireExpiredSession(d)).toBe("cleared");
    expect(calls).toEqual(["clear", "drop"]);
  });
  it("clears it too when the sponsor has already closed the expired token", async () => {
    const k = Keypair.generate().publicKey;
    const { d, calls } = world({ stored: [{ key: k, validUntil: NOW - 1 }], reader: k });
    expect(await retireExpiredSession(d)).toBe("cleared");
    expect(calls).toEqual(["clear", "drop"]);
  });
  it("keeps the key here if the chain call fails, for a retry", async () => {
    const k = Keypair.generate().publicKey;
    const { d, calls } = world({ stored: [{ key: k, validUntil: NOW - 1 }], reader: k, clearFails: true });
    await expect(retireExpiredSession(d)).rejects.toThrow();
    expect(calls).toEqual(["clear"]);
  });
  it("leaves a seated player to the renew prompt", async () => {
    const k = Keypair.generate().publicKey;
    const { d, calls } = world({ stored: [{ key: k, validUntil: NOW - 1 }], reader: k, seated: true });
    expect(await retireExpiredSession(d)).toBe("seated");
    expect(calls).toEqual([]);
  });
  it("does nothing while a session is still valid, or while a new key waits for its token", async () => {
    const k = Keypair.generate().publicKey, next = Keypair.generate().publicKey;
    const valid = world({ stored: [{ key: k, validUntil: NOW - 1 }], tokens: new Map([[k.toBase58(), NOW + 3600]]), reader: k });
    expect(await retireExpiredSession(valid.d)).toBe("valid");
    const pending = world({ stored: [{ key: k, validUntil: NOW - 1 }, { key: next, validUntil: NOW + 86_400 }], reader: k });
    expect(await retireExpiredSession(pending.d)).toBe("valid");
    expect([...valid.calls, ...pending.calls]).toEqual([]);
  });
  it("only forgets expired keys that are not the ledger's reader, and does nothing with none stored", async () => {
    const k = Keypair.generate().publicKey, other = Keypair.generate().publicKey;
    const replaced = world({ stored: [{ key: k, validUntil: NOW - 1 }], reader: other });
    expect(await retireExpiredSession(replaced.d)).toBe("dropped");
    expect(replaced.calls).toEqual(["drop"]);
    const zero = world({ stored: [{ key: k, validUntil: NOW - 1 }] });
    expect(await retireExpiredSession(zero.d)).toBe("dropped");
    const none = world({ stored: [] });
    expect(await retireExpiredSession(none.d)).toBe("none");
    expect(none.calls).toEqual([]);
  });
});
