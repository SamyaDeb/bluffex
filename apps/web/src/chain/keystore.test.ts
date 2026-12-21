import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { Keystore, memoryKV } from "./keystore";

describe("key storage", () => {
  it("keeps the wallet, sealing key and session over a reload", async () => {
    const kv = memoryKV(), a = new Keystore(kv);
    expect(await a.hasWallet()).toBe(false);
    const w = await a.wallet(), seal = await a.seal(w.publicKey), s = Keypair.generate();
    await a.saveSession(w.publicKey, s, 1_900_000_000);
    const b = new Keystore(kv); // a reload
    expect((await b.wallet()).publicKey.equals(w.publicKey)).toBe(true);
    expect((await b.seal(w.publicKey)).publicKey).toEqual(seal.publicKey);
    const back = (await b.session(w.publicKey))!;
    expect(back.key.publicKey.equals(s.publicKey) && back.validUntil === 1_900_000_000).toBe(true);
  });
  it("a new burner keeps the old one, and the next session becomes current only when told", async () => {
    const kv = memoryKV(), k = new Keystore(kv), first = await k.wallet(), second = await k.replaceWallet();
    expect(second.publicKey.equals(first.publicKey)).toBe(false);
    expect((await k.retired()).map(String)).toEqual([first.publicKey.toBase58()]);
    expect((await k.seal(second.publicKey)).publicKey).not.toEqual((await k.seal(first.publicKey)).publicKey);
    const next = Keypair.generate();
    await k.saveSession(second.publicKey, next, 5, "next");
    expect(await k.session(second.publicKey)).toBeNull();
    await k.promoteSession(second.publicKey);
    expect((await k.session(second.publicKey))!.key.publicKey.equals(next.publicKey)).toBe(true);
  });
  it("logout forgets both session keys and keeps the wallet and sealing key", async () => {
    const kv = memoryKV(), k = new Keystore(kv), w = await k.wallet(), seal = await k.seal(w.publicKey);
    await k.saveSession(w.publicKey, Keypair.generate(), 9);
    await k.saveSession(w.publicKey, Keypair.generate(), 9, "next");
    await k.dropSessions(w.publicKey);
    expect(await k.session(w.publicKey)).toBeNull();
    expect(await k.session(w.publicKey, "next")).toBeNull();
    expect((await k.wallet()).publicKey.equals(w.publicKey)).toBe(true);
    expect((await k.seal(w.publicKey)).publicKey).toEqual(seal.publicKey);
  });
  it("exports the wallet in the Solana CLI's format, and stores no secret as text", async () => {
    const kv = memoryKV(), k = new Keystore(kv), w = await k.wallet();
    expect(Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await k.exportWallet()))).publicKey.equals(w.publicKey)).toBe(true);
    expect(await kv.get("wallet")).toBeInstanceOf(Uint8Array);
  });
});
