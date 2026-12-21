// Golden deck vectors, written from doc 03 "Shuffle and deal, exactly" and not from
// the Rust code. Run: node programs/market_holdem/tests/deck-vectors.mjs > fixtures/deck-vectors.json
import { createHash } from "node:crypto";

const sha256 = (...parts) => parts.reduce((h, p) => h.update(p), createHash("sha256")).digest();

function shuffle(seed) {
  const deck = [];
  for (let v = 1; v <= 5; v++) deck.push(v, v, -v, -v);
  const bytes = [];
  for (let k = 0; k < 8; k++) {
    const counter = Buffer.alloc(4);
    counter.writeUInt32LE(k);
    bytes.push(...sha256(seed, counter));
  }
  let used = 0;
  let rejected = 0;
  for (let i = 19; i >= 1; i--) {
    const n = i + 1;
    const limit = Math.floor(256 / n) * n;
    let b = bytes[used++];
    while (b >= limit) {
      rejected++;
      b = bytes[used++];
    }
    const j = b % n;
    const held = deck[i];
    deck[i] = deck[j];
    deck[j] = held;
  }
  return { deck, used, rejected };
}

const seeds = {
  zeros: Buffer.alloc(32),
  counting: Buffer.from(Array.from({ length: 32 }, (_, i) => i)),
  ones: Buffer.alloc(32, 0xff),
  text: sha256("market hold'em"),
};
// The one of 1,000 numbered seeds that drops the most bytes.
const numbered = Array.from({ length: 1000 }, (_, i) => sha256(`seed ${i}`));
seeds.mostRejected = numbered.reduce((best, s) => (shuffle(s).rejected > shuffle(best).rejected ? s : best));

const vectors = Object.entries(seeds).map(([name, seed]) => {
  const { deck, used, rejected } = shuffle(seed);
  const commitment = sha256(Buffer.from(Int8Array.from(deck).buffer), seed).toString("hex");
  // Seats 0, 2 and 3 with the button on 2: the order left of the button is 3, 0, 2.
  const order = [3, 0, 2];
  const deal = Object.fromEntries(order.map((seat, k) => [seat, [deck[k], deck[k + order.length]]]));
  return { name, seed: seed.toString("hex"), deck, commitment, bytes_used: used, bytes_rejected: rejected, deal: { button: 2, cards: deal } };
});
console.log(JSON.stringify({ description: "Golden vectors for the doc 03 shuffle, from programs/market_holdem/tests/deck-vectors.mjs", vectors }, null, 2));
