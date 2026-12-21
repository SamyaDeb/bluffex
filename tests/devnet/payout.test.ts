// The independent payout calculation against the owner-approved demo hands. `npm test`.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { outcome } from "./payout.ts";

const { hands } = JSON.parse(fs.readFileSync(new URL("../../fixtures/demo-hands.json", import.meta.url), "utf8"));
for (const h of hands) test(h.id, () => {
  const four = (o: any, zero: any) => [0, 1, 2, 3].map((s) => o?.[s] ?? zero), bits = (xs: number[]) => xs.reduce((a, s) => a | (1 << s), 0), e = h.expected;
  const folded = Object.values(h.streets).flat().filter((x: any) => x.action === "fold").map((x: any) => x.seat);
  const r = outcome({
    dealtIn: bits(h.seats), folded: bits(folded), revealed: bits(e.revealed_seats ?? []), button: h.button, cards: four(h.cards, [0, 0]),
    prices: ["P0", "P1", "P2", "P3"].map((p) => BigInt(h.prices[p] ?? 0)), contributions: four(e.contributions, 0).map(BigInt), locks: four(e.locks, 0),
  });
  assert.equal(r.end, e.end === "fold_win" ? "fold_win" : e.end);
  assert.equal(r.pot, BigInt(e.pot));
  assert.equal(r.rake, BigInt(e.rake));
  assert.deepEqual(r.payouts, four(e.payouts, 0).map(BigInt));
  if (e.winners) assert.deepEqual(r.winners, [...e.winners].sort());
});
