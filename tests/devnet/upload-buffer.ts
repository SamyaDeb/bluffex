// Writes a program binary into a loader buffer (created if missing), slowly enough for the
// public devnet RPC. The Solana CLI gets rate limited there and never finishes. Safe to
// run again: it only sends the chunks that are missing.
// Usage: tsx upload-buffer.ts <program.so>
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import fs from "node:fs";
import os from "node:os";

const dir = `${os.homedir()}/.config/solana/market-holdem/game`;
const load = (n: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(`${dir}/${n}.json`, "utf8"))));
const payer = load("deployer"), bufferKey = load("deploy-buffer"), buffer = bufferKey.publicKey;
const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const HEADER = 37, CHUNK = 1000, GAP_MS = 300;
const conn = new Connection("https://api.devnet.solana.com", { commitment: "confirmed", disableRetryOnRateLimit: true });
const sleep = (t: number) => new Promise((r) => setTimeout(r, t));
async function retry<T>(f: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) try { return await f(); } catch (e) { if (i > 12) throw e; await sleep(3000); }
}

const so = fs.readFileSync(process.argv[2]);
if (!(await retry(() => conn.getAccountInfo(buffer)))) {
  // Locks the rent until the upgrade, or `solana program close`, returns it.
  const space = HEADER + so.length, lamports = await retry(() => conn.getMinimumBalanceForRentExemption(space));
  const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: (await retry(() => conn.getLatestBlockhash())).blockhash }).add(
    SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: buffer, space, lamports, programId: LOADER }),
    new TransactionInstruction({ programId: LOADER, data: Buffer.alloc(4), keys: [{ pubkey: buffer, isSigner: false, isWritable: true }, { pubkey: payer.publicKey, isSigner: false, isWritable: false }] }));
  tx.sign(payer, bufferKey);
  console.log("create buffer", await conn.sendRawTransaction(tx.serialize()), lamports, "lamports");
  for (let i = 0; i < 30 && !(await retry(() => conn.getAccountInfo(buffer))); i++) await sleep(2000);
}
for (let round = 1; round <= 8; round++) {
  const info = await retry(() => conn.getAccountInfo(buffer));
  if (!info) throw new Error("the buffer does not exist");
  const have = info.data.subarray(HEADER), missing: number[] = [];
  for (let at = 0; at < so.length; at += CHUNK) if (!have.subarray(at, at + CHUNK).equals(so.subarray(at, at + CHUNK))) missing.push(at);
  console.log(`round ${round}: ${missing.length} chunks missing`);
  if (!missing.length) process.exit(0);
  let hash = "", made = 0;
  for (const at of missing) {
    if (Date.now() - made > 20_000) { hash = (await retry(() => conn.getLatestBlockhash())).blockhash; made = Date.now(); }
    const bytes = so.subarray(at, at + CHUNK), head = Buffer.alloc(16);
    head.writeUInt32LE(1, 0); head.writeUInt32LE(at, 4); head.writeBigUInt64LE(BigInt(bytes.length), 8);
    const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: hash }).add(new TransactionInstruction({
      programId: LOADER, data: Buffer.concat([head, bytes]),
      keys: [{ pubkey: buffer, isSigner: false, isWritable: true }, { pubkey: payer.publicKey, isSigner: true, isWritable: false }],
    }));
    tx.sign(payer);
    await retry(() => conn.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 5 }));
    await sleep(GAP_MS);
  }
  await sleep(15_000);
}
process.exit(1);
