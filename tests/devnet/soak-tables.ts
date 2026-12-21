// The Phase 11 soak on the final program: bots on several house tables at once, with the
// relayer's processes around them (doc 08).
//   tsx soak-tables.ts [hands=500] [tables=30,31,32]     two bots a table, seats 2 and 3
// After every hand on any table the whole book (G18) must balance, and the payout must match
// payout.ts. Target: that many hands with no failed or stuck one. A failed hand stays in the
// evidence and fails the run. Bots must never appear in the season.
// Evidence: evidence/devnet/bot-soak.json. No cards except those shown, no balance of a bot.
import { createHash } from "node:crypto";
import fs from "node:fs";
import {
  appendRun, base, clockOffset, decode, deployer, END_NAMES, errMsg, escrowKey, type Hand, HAS_SEASON, houseKey, isNobody, ledgerKey, load, log, NOBODY, observer, PER_CORE_VERSION, potOf, programDataKey, PROGRAM_ID, ROOT, seasonKey, seatsOf, sleep, STATE,
  STATE_NAMES, sum, type Table, TableKeys, TEE_URL, verifyTee, waitFor,
} from "./lib.ts";
import { outcome } from "./payout.ts";
import { botWallet, Stack } from "./stack.ts";

const HANDS = Number(process.argv[2] ?? 500), IDS = (process.argv[3] ?? "30,31,32").split(",").map((x) => BigInt(x));
const bots = IDS.flatMap((id, i) => [2, 3].map((seat, j) => ({ name: `bot-${2 * i + j + 1}`, id, seat }))), names = bots.map((b) => b.name);
const started = Date.now(), stack = new Stack("soak-tables", { LIMIT_PER_WALLET: "20", LIMIT_PER_IP: "200", SPONSOR_HOURLY_CAP: "300" });
for (const f of fs.readdirSync(stack.dir)) if (/-counts\.json$|-limits\.json$/.test(f)) fs.rmSync(`${stack.dir}/${f}`);
const D = await observer(deployer), people = await Promise.all(["player-a", "player-b"].map(async (n) => ({ per: await observer(load(n)), key: ledgerKey(load(n).publicKey) })));
let offset = await clockOffset(D);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex"), so = fs.readFileSync(`${ROOT}target/deploy/market_holdem.so`);
const ev: any = { mode: "tables", program_id: PROGRAM_ID.toBase58(), binary_sha256: sha(so), tables: IDS.map(String), bots: names.length, target: HANDS, settings: { sponsor_limits: "raised for this run: all bots share one machine's address" }, hands: [], failures: [] };

// ---------- one table, from public state only ----------
interface Seen<T> { v: T; slot: number; at: number }
class Watched {
  readonly keys: TableKeys;
  readonly hands: Seen<Hand>[] = [];
  readonly tables: Seen<Table>[] = [];
  constructor(readonly id: bigint) {
    this.keys = new TableKeys(id);
    const note = <T>(list: Seen<T>[], v: T, slot: number) => {
      list.push({ v, slot, at: Date.now() });
      list.sort((a, b) => a.slot - b.slot);
      if (list.length > 1_500) list.splice(0, 500);
    };
    D.watch(this.keys.hand, (d, slot) => note(this.hands, decode("Hand", d), slot));
    D.watch(this.keys.table, (d, slot) => note(this.tables, decode("Table", d), slot));
  }
  /** Follows the next hand to its end and checks it. Null once `stop` says so before a deal. */
  async next(after: bigint, stop: () => boolean): Promise<any | null> {
    let n = 0n;
    for (const end = Date.now() + 300_000; !n; await sleep(100)) {
      const h = this.hands.at(-1)?.v;
      if (h && h.handNumber > after && h.state !== STATE.WAITING) n = h.handNumber;
      else if (stop()) return null;
      else if (Date.now() > end) return { table: this.id.toString(), hand_number: (after + 1n).toString(), problems: ["no hand started for 5 minutes"] };
    }
    const r: any = { table: this.id.toString(), hand_number: n.toString(), problems: [] }, problem = (p: string) => r.problems.push(p), mine = () => this.hands.filter((x) => x.v.handNumber === n);
    let end: Seen<Hand> | undefined;
    for (; !(end = mine().find((x) => x.v.state === STATE.SETTLED)); await sleep(100)) {
      const last = this.hands.at(-1)!;
      if (last.v.handNumber > n || (last.v.state === STATE.WAITING && mine().length > 1)) return problem("given up before the deal"), r;
      if (last.v.state !== STATE.WAITING && (Date.now() + offset) / 1000 > last.v.deadline + 30) return problem(`stuck in ${STATE_NAMES[last.v.state]}`), r;
    }
    await sleep(600); // let the table's subscription catch up
    const seen = mine(), dealt = seen.find((x) => x.v.state === STATE.BETTING), before = seen.filter((x) => x.v.state !== STATE.SETTLED).at(-1), R = end.v.lastResult;
    if (!dealt || !before) return problem("not observed from its start"), r;
    const h = before.v, players = seatsOf(h.dealtIn), asOf = (slot: number) => this.tables.filter((x) => x.slot <= slot).at(-1)!.v, chips = (t: Table) => sum(players.map((s) => t.seats[s].stack));
    if (chips(asOf(dealt.slot)) + potOf(dealt.v) !== chips(asOf(end.slot)) + potOf(end.v) + R.rake) problem("stacks + pot + rake do not reconcile");
    if (R.pot !== R.rake + sum(R.payouts) + sum(R.refunds)) problem("the pot was not fully paid out");
    const own = outcome({ dealtIn: h.dealtIn, folded: h.folded, revealed: h.revealed, button: h.button, cards: h.cards, prices: h.prices, contributions: h.committedHand, locks: h.locks });
    if (!(own.end === END_NAMES[R.end] && own.pot === R.pot && own.rake === R.rake && own.payouts.join() === R.payouts.join() && own.refunds.join() === R.refunds.join() && own.winners.join() === seatsOf(R.winners).join())) problem("the payout differs from the independent calculation");
    const acted = stack.lines.filter((l) => l.event === "acted" && l.hand === n.toString() && bots.some((b) => b.name === l.process && b.id === this.id));
    Object.assign(r, {
      end: END_NAMES[R.end], seconds: Math.round((end.at - (seen.find((x) => x.v.state === STATE.SEEDING) ?? dealt).at) / 100) / 10, pot: R.pot.toString(), rake: R.rake.toString(), payouts: R.payouts.map(String), revealed_seats: seatsOf(R.revealed),
      public_locks: [...R.locks], // public only for revealed seats (the program writes 0 for the rest)
      prices: R.prices.map(String), action_confirm_ms: acted.map((l) => l.confirm_ms),
      timed_out_turns: seen.filter((x, i) => i > 0 && seen[i - 1].v.actor !== NOBODY && x.v.lastActions[seen[i - 1].v.actor] & 0x80 && !(seen[i - 1].v.lastActions[seen[i - 1].v.actor] & 0x80)).length,
    });
    if (R.end === 3) r.void_reason = R.prices.some((p) => p === 0n) ? "a price was not captured in its window" : "nobody revealed";
    return r;
  }
}
const watched = IDS.map((id) => new Watched(id));

// ---------- the whole book (G18), over every table of the run ----------
let outside: bigint | null = null, checking: Promise<unknown> = Promise.resolve();
const checks = { made: 0, balanced: 0, most_reads: 0 };
/** One moment: the ledgers must be the same before and after the tables are read, because
 *  chips move between a ledger and a seat. A book that is really wrong stays wrong. */
async function balance(): Promise<void> {
  const ledgers = async () => [...(await Promise.all(people.map(async (p) => (await p.per.read("PlayerLedger", p.key))!.available))), ...(await Promise.all(names.map((n) => stack.audit(n))))];
  for (let reads = 1; ; reads++) {
    const first = await ledgers(), [house, ...rest] = await D.accounts([houseKey, ...watched.flatMap((w) => [w.keys.table, w.keys.hand])]), escrow = await base.tokens(escrowKey), second = await ledgers();
    const chips = watched.map((_, i) => sum(decode("Table", rest[2 * i]!.data).seats.map((s) => s.stack)) + potOf(decode("Hand", rest[2 * i + 1]!.data)));
    const visible = sum(first) + sum(chips) + decode("HouseLedger", house!.data).accrued, still = first.join() === second.join();
    if (still && outside === null) outside = escrow - visible; // ledgers this run cannot read; measured once, then held constant
    if (still && escrow === visible + outside!) {
      checks.made++, checks.balanced++;
      checks.most_reads = Math.max(checks.most_reads, reads);
      return;
    }
    if (reads >= 8) {
      checks.made++;
      throw new Error("the books do not balance");
    }
    await sleep(700);
  }
}
const inTurn = (f: () => Promise<void>) => (checking = checking.then(f, f)) as Promise<void>;

const season = async () => {
  if (!HAS_SEASON) return null;
  const s = decode("Season", (await D.account(seasonKey))!.data);
  return { people: s.players.filter((p) => !isNobody(p.wallet)).length, bots_in_it: s.players.filter((p) => names.some((n) => botWallet(n).equals(p.wallet))).length, clock: s.clock };
};
const spread = (xs: number[]) => {
  const s = xs.filter((x) => typeof x === "number").sort((a, b) => a - b), q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return s.length ? { count: s.length, p50: q(0.5), p95: q(0.95), max: s.at(-1) } : null;
};
const sol = async () => ({ deployer: await base.balance(deployer.publicKey), sponsor: await base.balance(load("sponsor").publicKey) }), solBefore = await sol();
let stop = false;
process.on("SIGINT", () => (stop = true));
try {
  const chain = (await base.account(programDataKey))!.data.subarray(45, 45 + so.length);
  if (sha(chain) !== ev.binary_sha256) throw new Error("the program on devnet is not the local build");
  ev.per = { url: TEE_URL, version: (await D.call("getVersion")).core, attestation: (await verifyTee(TEE_URL)).status };
  if (ev.per.version !== PER_CORE_VERSION) throw new Error("unexpected validator version");
  stack.sponsor(), stack.health(), stack.signer(names);
  await Promise.all([stack.wait("sponsor", "listening", 60_000), stack.wait("bot-signer", "listening", 60_000)]);
  stack.crank("crank-a");
  await stack.wait("crank-a", "started", 60_000);
  for (const b of bots) stack.bot(b.name, b.seat, { BOT_TABLE: b.id.toString(), SESSION_SECONDS: "21600" });
  await Promise.all(names.map((n) => stack.wait(n, "sat", 240_000)));
  await inTurn(balance);
  ev.season_before = await season();
  log("seated; the books balance");
  await Promise.all(watched.map(async (w) => {
    let n = w.hands.at(-1)?.v.handNumber ?? 0n;
    // The hand under way was not seen from its start.
    if (w.hands.at(-1) && [STATE.WAITING, STATE.SETTLED].every((s) => s !== w.hands.at(-1)!.v.state)) await waitFor(async () => [STATE.WAITING, STATE.SETTLED].some((s) => s === w.hands.at(-1)!.v.state), 240_000);
    while (!stop && ev.hands.length < HANDS) {
      const r = await w.next(n, () => stop || ev.hands.length >= HANDS);
      if (!r) break;
      n = BigInt(r.hand_number);
      await inTurn(balance).then(() => (r.books_balance = true), (e) => r.problems.push(errMsg(e)));
      ev.hands.push(r);
      if (r.problems.length && ev.failures.push(r) >= 5) stop = true;
      if (ev.hands.length % 30 === 0) offset = await clockOffset(D);
      log(`${ev.hands.length}/${HANDS} table ${w.id} hand ${n}: ${r.end ?? "-"} ${r.seconds ?? "-"} s ${r.problems.length ? "PROBLEM " + r.problems.join("; ") : "ok"}`);
    }
  }));
  ev.season_after = await season();
  ev.health_at_the_end = await fetch("http://127.0.0.1:28789/health").then((r) => r.json());
} catch (e) {
  ev.failed = errMsg(e);
} finally {
  const hs: any[] = ev.hands, shown = hs.flatMap((h) => (h.end === "showdown" ? h.revealed_seats.map((s: number) => h.public_locks[s]) : []));
  ev.conservation = checks;
  ev.summary = {
    hands: hs.length, ends: hs.reduce((a, h) => ((a[h.end ?? "failed"] = (a[h.end ?? "failed"] ?? 0) + 1), a), {}), by_table: hs.reduce((a, h) => ((a[h.table] = (a[h.table] ?? 0) + 1), a), {}), hand_seconds: spread(hs.map((h) => h.seconds)),
    action_confirm_ms: spread(hs.flatMap((h) => h.action_confirm_ms ?? [])), timed_out_turns: hs.reduce((a, h) => a + (h.timed_out_turns ?? 0), 0),
    cash_out: { revealed_seats: shown.length, locked_on_flop: shown.filter((x) => x === 1).length, locked_on_turn: shown.filter((x) => x === 2).length },
  };
  ev.bot_retries = stack.lines.filter((l) => l.event === "retry").reduce((a: any, l) => ((a[l.reason] = (a[l.reason] ?? 0) + 1), a), {});
  ev.cannot_open_cards = stack.lines.filter((l) => l.event === "cannot_open_cards").length;
  ev.pass = !ev.failed && hs.length >= HANDS && !ev.failures.length && checks.made === checks.balanced && !ev.season_after?.bots_in_it;
  await stack.stopAll();
  ev.seats_left = {};
  for (const w of watched) ev.seats_left[w.id.toString()] = (await D.read("Table", w.keys.table))!.seats.filter((s) => !isNobody(s.wallet)).length;
  const after = await sol();
  ev.lamports_spent = { deployer: solBefore.deployer - after.deployer, sponsor: solBefore.sponsor - after.sponsor };
  ev.minutes = Math.round((Date.now() - started) / 6_000) / 10;
  appendRun("bot-soak.json", "Phase 7: bots on devnet and devnet-tee with the relayer around them. Every run is appended, failed ones too.", ev);
  log("pass:", ev.pass, ev.failed ?? "", JSON.stringify(ev.summary), JSON.stringify(ev.lamports_spent));
  process.exit(ev.pass ? 0 : 1);
}
