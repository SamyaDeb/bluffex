// Records public Table and Hand bytes from real hands for the web adapter's unit tests
// (apps/web/src/chain/fixtures/hands.json). player-a sits at the house table, the house
// bots join, and it plays: it lets its clock run out in its first hand until it is sat
// out (G23), sits in again, then calls or checks, raises now and then, and reveals. It
// signs with its wallet on the PER, so nothing here costs SOL. Only public accounts are
// saved; its cards stay in memory. Usage: tsx record-hands.ts [hands]
import fs from "node:fs";
import { ACTION_TIMEOUT, betweenHands, decode, gameTable, has, load, log, observer, Player, QUEUE, ROOT, SealKey, sleep, STATE, STATE_NAMES, toBase64, type Hand, type OpenedHand, type Table } from "./lib.ts";

const HANDS = Number(process.argv[2] ?? 6), wallet = load("player-a"), { keys } = gameTable();
const per = await observer(wallet), seal = SealKey.generate(), player = new Player(per, wallet.publicKey, keys.id, QUEUE, seal);
const out = new URL("../../apps/web/src/chain/fixtures/hands.json", import.meta.url).pathname;
const saved: Record<string, { table: string; hand: string; hero: string }> = {}, seen: string[] = [];
let table: Table | null = null, tableBytes = "", hand: Hand | null = null, handBytes = "";

function label(t: Table, h: Hand): string[] {
  const street = ["preflop", "flop", "turn", "river"][h.street], me = t.seats.findIndex((s) => s.wallet.equals(wallet.publicKey));
  const out: string[] = [STATE_NAMES[h.state]];
  if (h.state === STATE.BETTING) out.push(`betting-${street}`, h.actor === me ? "betting-my-turn" : "betting-other-turn");
  if (h.state === STATE.CAPTURE) out.push(`capture-p${h.prices.findIndex((p) => p === 0n)}`);
  if (h.state === STATE.SETTLED) out.push(`settled-${["none", "showdown", "fold_win", "void"][h.lastResult.end]}`, ...(h.lastResult.winners & (h.lastResult.winners - 1) ? ["settled-split"] : []));
  if (h.lastActions.some((a) => a & ACTION_TIMEOUT)) out.push("timeout");
  if (me >= 0 && t.seats[me].satOut) out.push("sat-out");
  if (h.state === STATE.REVEAL && h.revealed) out.push("reveal-some-shown");
  return out;
}
function keep() {
  if (!table || !hand) return;
  const tag = `${hand.handNumber}:${hand.state}:${hand.street}:${hand.actor}:${hand.revealed}:${hand.prices.filter((p) => p).length}`;
  if (seen.at(-1) !== tag) seen.push(tag);
  for (const l of label(table, hand)) if (!saved[l]) saved[l] = { table: tableBytes, hand: handBytes, hero: wallet.publicKey.toBase58() };
}
per.watch(keys.table, (d) => ((table = decode("Table", d)), (tableBytes = toBase64(d)), keep()));
per.watch(keys.hand, (d) => ((hand = decode("Hand", d)), (handBytes = toBase64(d)), keep()));

const s0 = await player.snapshot();
let seat = s0.table.seats.findIndex((s) => s.wallet.equals(wallet.publicKey));
const sitAt = Date.now();
if (seat < 0) {
  seat = s0.table.seats.findIndex((s) => s.wallet.toBase58() === "11111111111111111111111111111111");
  await player.sit(seat);
}
log("sat", { seat });
let firstDeal = 0, played = 0, start = null as bigint | null, cards = null as { n: bigint; o: OpenedHand } | null, sitInDone = false;
const recorded = new Set<bigint>();
const end = Date.now() + 15 * 60_000;
while (Date.now() < end) {
  const { table: t, hand: h } = await player.snapshot();
  const me = t.seats[seat];
  if (start === null && h.state >= STATE.BETTING && !betweenHands(h) && has(h.dealtIn, seat)) (start = h.handNumber), (firstDeal = Date.now() - sitAt), log("first deal", { ms: firstDeal });
  if (start !== null && betweenHands(h) && h.handNumber - start + 1n >= BigInt(HANDS)) break;
  if (h.state === STATE.SEEDING && has(h.eligible, seat) && !has(h.submitted, seat)) await player.submitEntropy(seat, h).catch(() => {});
  else if (h.state >= STATE.BETTING && !betweenHands(h) && has(h.dealtIn, seat) && cards?.n !== h.handNumber) {
    const o = await player.openCards(seat, h);
    if (o) cards = { n: h.handNumber, o };
  }
  if (h.state === STATE.BETTING && h.actor === seat && start !== null && (sitInDone || h.handNumber > start + 1n)) {
    // After the timeouts: call or check, and raise sometimes.
    const l = (await import("./lib.ts")).legalActions(t, h, seat);
    const pick = l.raise !== null && Math.random() < 0.25 ? "raise" : l.bet !== null && Math.random() < 0.3 ? "bet" : l.check ? "check" : "call";
    await player.act(h, pick, cards?.n === h.handNumber ? cards.o : null).catch(() => {});
  }
  if (h.state === STATE.REVEAL && cards?.n === h.handNumber && has(h.dealtIn, seat) && !has(h.folded, seat) && !has(h.revealed, seat)) await player.reveal(seat, h, cards.o).catch(() => {});
  if (betweenHands(h) && has(h.lastResult.dealtIn, seat) && !recorded.has(h.lastResult.handNumber)) {
    recorded.add(h.lastResult.handNumber);
    await player.recordResult(h).catch(() => {});
  }
  if (betweenHands(h) && me.satOut && !sitInDone) {
    await sleep(2500); // let the snapshot of the sat-out seat be saved
    if (me.stack >= t.limits.minToDeal) await player.sitIn(seat).then(() => (sitInDone = true), () => {});
    else await player.topUp(seat).then(() => player.sitIn(seat)).then(() => (sitInDone = true), () => {});
  }
  if (start !== null && h.handNumber > start + 2n) sitInDone = true; // it was never sat out; play normally
  await sleep(150);
  played = start === null ? 0 : Number(h.handNumber - start);
}
// Leave between hands.
for (let i = 0; i < 400; i++) {
  const { table: t, hand: h } = await player.snapshot();
  if (!t.seats[seat].wallet.equals(wallet.publicKey)) break;
  if (h.state === STATE.SEEDING && has(h.eligible, seat) && !has(h.submitted, seat)) {
    await player.leave(seat).catch(() => {});
    continue;
  }
  if (betweenHands(h)) await player.leave(seat).catch(() => {});
  if (h.state === STATE.REVEAL && cards?.n === h.handNumber && has(h.dealtIn, seat) && !has(h.folded, seat) && !has(h.revealed, seat)) await player.reveal(seat, h, cards.o).catch(() => {});
  await sleep(300);
}
fs.mkdirSync(new URL(".", `file://${out}`).pathname, { recursive: true });
fs.writeFileSync(out, JSON.stringify({ note: "Public Table and Hand bytes from devnet-tee, recorded by tests/devnet/record-hands.ts. One snapshot per label; `sequence` is the order of distinct states seen.", program: "EJZmqyf34uHSM6YM4gSD8srUXFKyv7RmedZbP7ti1PJT", first_deal_ms: firstDeal, hands: played, snapshots: saved, sequence: seen }, null, 1) + "\n");
log("saved", Object.keys(saved), "hands", played);
process.exit(0);
