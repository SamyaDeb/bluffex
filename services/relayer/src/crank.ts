// Crank backup. The Hydra crank does the work; this only steps in when a step is overdue,
// when a price is due, or when a table has lost its crank. Everything it sends is
// permissionless and does nothing if somebody else was first, so any number of these may
// run at once. It also evicts a seat that has sat out longer than the table allows (doc 02),
// between hands, so an abandoned player never holds a house seat for good.
import { ComputeBudgetProgram, Keypair, type PublicKey } from "@solana/web3.js";
import {
  Base, betweenHands, clockOffset, type Config, configKey, decode, decodeCrank, decodeFeed, dueStep, eligibleSeats, type Hand, isNobody, keypairSigner, type Landed, openTables, Per, randomBytes, sleep,
  SOL_USD_FEED, STATE, stepBetween, type Table, TableInstructions, TableKeys,
} from "@bluffex/protocol";
import path from "node:path";
import { env, envNumber, logger, onStop, readJson, reason, startUp, stateDir, urls, writeFile } from "./common.ts";

const name = env("INSTANCE", "crank"), log = logger(name), GRACE_MS = envNumber("OVERDUE_MS", 1_000), BURST_MS = 150;
// The PER charges nothing, so a throw-away key is enough. There is no secret to keep.
const signer = keypairSigner(Keypair.generate()), per = await Per.connect(urls().per, signer), base = new Base(urls().base);
let config: Config = await startUp(base, []);

interface Counts { by_this_process: Record<string, number>; by_the_crank_or_others: Record<string, number>; advances_sent: number; advances_failed: number; cranks_restored: number; evicted?: number }
const file = path.join(stateDir(), `${name}-counts.json`), counts = readJson<Record<string, Counts>>(file, {});
const save = () => writeFile(file, JSON.stringify(counts, null, 1));
const add = (o: Record<string, number>, k: string) => (o[k] = (o[k] ?? 0) + 1);

let offset = await clockOffset(per);
let feedTime: number | null = null;
per.watch(SOL_USD_FEED, (d) => (feedTime = decodeFeed(d).publishTime));

class Watched {
  private hand: Hand | null = null;
  private table: Table | null = null;
  private due = "";
  private since = 0;
  private lastSend = 0;
  private lastCheck = 0;
  private sent = 0;
  private busy = false;
  private lastEvict = 0;
  /** Slots in which an `advance` of ours landed. */
  private readonly mine = new Set<number>();
  private readonly stops: (() => void)[];
  private readonly ix: TableInstructions;
  readonly count: Counts;
  constructor(private readonly keys: TableKeys) {
    this.ix = new TableInstructions(keys, config.oracleQueue);
    this.count = counts[keys.id.toString()] ??= { by_this_process: {}, by_the_crank_or_others: {}, advances_sent: 0, advances_failed: 0, cranks_restored: 0 };
    this.stops = [per.watch(keys.table, (d) => (this.table = decode("Table", d))), per.watch(keys.hand, (d, slot) => this.onHand(decode("Hand", d), slot))];
  }
  close() {
    for (const stop of this.stops) stop();
  }
  private onHand(h: Hand, slot: number) {
    const step = this.hand && stepBetween(this.hand, h);
    this.hand = h;
    // Ours if one of our calls made this change. The PER stamps an update with the slot
    // before the one its transaction landed in (measured 6 of 6). Wait until that is known.
    if (step) setTimeout(() => {
      const own = this.mine.has(slot + 1);
      add(own ? this.count.by_this_process : this.count.by_the_crank_or_others, step);
      if (own) log("stepped", { table: this.keys.id.toString(), hand: h.handNumber.toString(), step });
    }, 5_000);
  }
  tick(now: number) {
    const { hand: h, table: t } = this;
    if (!h || !t || t.closed) return;
    const seconds = Math.floor((now + offset) / 1000);
    if (now - this.lastCheck > 2_000) this.checkCrank(now, t, h);
    if (now - this.lastEvict > 10_000 && betweenHands(h)) this.evictIdle(now, t, seconds);
    if (h.state === STATE.CAPTURE && seconds >= h.target && now - this.lastSend >= BURST_MS) return this.advance(now);
    const step = dueStep(config, t, h, seconds, feedTime);
    const key = step ? `${step}:${h.handNumber}:${h.state}:${h.requestNo}:${h.street}:${h.actor}:${h.deadline}` : "";
    if (key !== this.due) [this.due, this.since] = [key, now];
    if (step && now - this.since >= GRACE_MS && now - this.lastSend >= GRACE_MS) this.advance(now);
  }
  private advance(now: number) {
    this.lastSend = now;
    this.count.advances_sent++;
    // A different limit makes each call of a burst a transaction of its own.
    const unique = ComputeBudgetProgram.setComputeUnitLimit({ units: 250_000 + (this.sent++ % 1_000) });
    per.send([unique, this.ix.advance()]).then((x: Landed) => {
      this.mine.add(x.slot);
      setTimeout(() => this.mine.delete(x.slot), 30_000);
    }, () => this.count.advances_failed++);
  }
  /** Seats sat out past the table's eviction time go back to the player's private balance. */
  private evictIdle(now: number, t: Table, seconds: number) {
    this.lastEvict = now;
    t.seats.forEach((x, seat) => {
      if (isNobody(x.wallet) || !x.satOut || seconds < Number(x.satOutSince) + t.timers.evict) return;
      per.send([this.ix.evict(seat, signer.publicKey, x.wallet)]).then(
        () => ((this.count.evicted = (this.count.evicted ?? 0) + 1), log("evicted", { table: this.keys.id.toString(), seat })),
        (e) => log("evict_failed", { table: this.keys.id.toString(), seat, reason: reason(e) }),
      );
    });
  }
  /** A table needs a crank during a hand, and when two seats could start one. An empty
   *  table gets none, so a host can shut it down. */
  private checkCrank(now: number, t: Table, h: Hand) {
    this.lastCheck = now;
    if (this.busy || config.paused || (betweenHands(h) && eligibleSeats(t).length < 2)) return;
    this.busy = true;
    this.restore(t.crank).catch((e) => log("crank_check_failed", { table: this.keys.id.toString(), reason: reason(e) })).finally(() => (this.busy = false));
  }
  private async restore(current: PublicKey) {
    const none = isNobody(current);
    if (!none) {
      const c = await per.account(current);
      if (c?.data.length && decodeCrank(c.data).remaining > 0n) return;
    }
    const { signature } = await per.send([this.ix.ensureCrank(signer.publicKey, randomBytes(32), none ? null : current)]);
    this.count.cranks_restored++;
    log("crank_restored", { table: this.keys.id.toString(), signature });
  }
}

const tables = new Map<string, Watched>();
async function discover() {
  const open = new Set<string>();
  for (const t of await openTables(per)) {
    const id = t.id.toString();
    open.add(id);
    if (!tables.has(id)) {
      tables.set(id, new Watched(new TableKeys(t.id)));
      log("watching", { table: id });
    }
  }
  for (const [id, w] of tables) if (!open.has(id)) {
    w.close();
    tables.delete(id);
  }
}
const every = (ms: number, what: string, f: () => Promise<unknown>) => setInterval(() => f().catch((e) => log(`${what}_failed`, { reason: reason(e) })), ms);

await discover();
every(20_000, "discover", discover);
every(300_000, "clock", async () => (offset = await clockOffset(per)));
every(20_000, "config", async () => (config = (await per.read("Config", configKey)) ?? config));
every(12 * 3_600_000, "login", () => per.renew());
setInterval(save, 2_000);
onStop(save);
log("started", { tables: tables.size, clock_offset_ms: offset });
for (;;) {
  for (const w of tables.values()) w.tick(Date.now());
  await sleep(25);
}
