// Offline checks of the search and the deal recomputation. No network, no real data.
import { Needles, recompute, sha, table, ix, owner, sign, crankPda, hand, entropy } from "./s6-lib.js";
import bs58 from "bs58"; import zlib from "node:zlib"; import { Transaction, Keypair } from "@solana/web3.js"; import { randomBytes } from "node:crypto";
const ok = (c: boolean, m: string) => { if (!c) throw new Error("FAIL " + m); console.log("ok", m); };
const secret = randomBytes(32), n = new Needles(); n.add("x", secret);
for (const pad of [0, 1, 2, 3, 13]) {
  const blob = Buffer.concat([randomBytes(pad), secret, randomBytes(21)]);
  const forms: Record<string, string> = {
    b58: JSON.stringify({ r: bs58.encode(blob) }), b64: JSON.stringify({ r: [blob.toString("base64"), "base64"] }), hex: JSON.stringify({ r: "0x" + blob.toString("hex") }),
    array: JSON.stringify({ r: [...blob] }), zstd: JSON.stringify({ r: [(zlib as any).zstdCompressSync(blob).toString("base64"), "base64+zstd"] }),
    log: JSON.stringify({ logs: ["Program data: " + blob.toString("base64")] }), signed: `log [${[...new Int8Array(blob)].join(", ")}]`, plain: "x" + blob.toString("base64"),
  };
  for (const [k, v] of Object.entries(forms)) ok(n.scan(v).length === 1, `${k} found at offset ${pad}`);
}
ok(n.scan(JSON.stringify({ r: randomBytes(500).toString("base64") })).length === 0, "no false positive");
const r = recompute(randomBytes(32), [randomBytes(32), null, randomBytes(32), randomBytes(32)], 5n, 0);
ok(Object.keys(r.dealt).length === 3 && new Set(r.deckBytes).size === 10, "recompute shape");
(async () => {
  const size = async (i: any) => { const t = new Transaction().add(await i); t.feePayer = owner.publicKey; t.recentBlockhash = bs58.encode(randomBytes(32)); t.sign(owner); return t.serialize().length; };
  const seed = randomBytes(32);
  console.log("schedule tx bytes", await size(ix.schedule(seed, 10, 0, 250000)), "cancel", await size(ix.cancel(crankPda(seed))), "submit", await size(ix.submit(owner.publicKey, 0, secret)));
})();
