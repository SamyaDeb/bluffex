// Golden sealed hands, written from doc 03 "Sealed cards, exactly" and not from the Rust
// code. Run: node programs/market_holdem/tests/seal-vectors.mjs > fixtures/seal-vectors.json
// Every key and seed here is made up for the test.
import { createHash } from "node:crypto";
import { ristretto255 } from "@noble/curves/ed25519.js";

const { Point } = ristretto255;
const ORDER = 2n ** 252n + 27742317777372353535851937790883648493n;
const sha256 = (...parts) => parts.reduce((h, p) => h.update(p), createHash("sha256")).digest();
const hex = (bytes) => Buffer.from(bytes).toString("hex");
const scalar = (bytes) => BigInt(`0x${hex(Buffer.from(bytes).reverse())}`);
const tag = (name) => {
  const t = Buffer.from(`bluffex/v1/${name}`, "ascii");
  if (t.length !== 16) throw new Error(name);
  return t;
};

function seal({ seed, table, handNumber, seat, K, cards }) {
  const i = Buffer.from([seat]);
  const number = Buffer.alloc(8);
  number.writeBigUInt64LE(handNumber);
  const rBytes = sha256(tag("ephem"), seed, i);
  rBytes[31] &= 0x0f;
  const r = scalar(rBytes);
  const R = Point.BASE.multiply(r).toBytes();
  const S = Point.fromBytes(K).multiply(r).toBytes();
  const salt = sha256(tag("salt_"), seed, i).subarray(0, 30);
  const pad = sha256(tag("pad__"), S, R, K, table, number, i);
  const plain = Buffer.concat([Buffer.from(Int8Array.from(cards).buffer), salt]);
  const open = sha256(tag("open_"), table, number, i, plain);
  return { R, sealed: pad.map((b, n) => b ^ plain[n]), salt, open };
}

/** The client's side: only the secret scalar, and what is on chain. */
function unseal({ k, R, sealed, table, handNumber, seat }) {
  const number = Buffer.alloc(8);
  number.writeBigUInt64LE(handNumber);
  const K = Point.BASE.multiply(k).toBytes();
  const S = Point.fromBytes(R).multiply(k).toBytes();
  const pad = sha256(tag("pad__"), S, R, K, table, number, Buffer.from([seat]));
  const plain = Buffer.from(pad.map((b, n) => b ^ sealed[n]));
  return { cards: [plain.readInt8(0), plain.readInt8(1)], salt: plain.subarray(2) };
}

const cases = [
  { seat: 0, cards: [5, -5], handNumber: 1n },
  { seat: 1, cards: [-1, 1], handNumber: 2n },
  { seat: 2, cards: [3, 3], handNumber: 258n },
  { seat: 3, cards: [-4, -2], handNumber: 2n ** 64n - 1n },
];
const vectors = cases.map(({ seat, cards, handNumber }, n) => {
  const seed = n === 0 ? Buffer.alloc(32) : sha256(`seal seed ${n}`);
  const table = sha256(`seal table ${n}`);
  const k = scalar(sha256(`seal secret ${n}`)) % ORDER;
  const K = Point.BASE.multiply(k).toBytes();
  const { R, sealed, salt, open } = seal({ seed, table, handNumber, seat, K, cards });
  const back = unseal({ k, R, sealed, table, handNumber, seat });
  if (String(back.cards) !== String(cards) || hex(back.salt) !== hex(salt)) throw new Error("does not open");
  const secret = Buffer.from(k.toString(16).padStart(64, "0"), "hex").reverse();
  return {
    seed: hex(seed), table: hex(table), hand_number: String(handNumber), seat, cards,
    secret: hex(secret), key: hex(K), ephemeral_key: hex(R), sealed: hex(sealed), salt: hex(salt), open: hex(open),
  };
});
const description = "Golden vectors for the doc 03 sealed cards, from programs/market_holdem/tests/seal-vectors.mjs. All keys are made up.";
console.log(JSON.stringify({ description, vectors }, null, 2));
