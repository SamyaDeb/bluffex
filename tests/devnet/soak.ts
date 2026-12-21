// Bots play on devnet-tee with the relayer's processes around them (doc 14, Phase 7).
//   tsx soak.ts drills        kill tests, a cancelled crank, two crank backups, privacy
//   tsx soak.ts run [hands=50] [bots=4] [backups=1]   that many hands in a row, unattended
// Every hand is checked from public state, and its payouts against payout.ts. Any hand that
// fails, or is given up, sets the count back to zero and stays in the evidence.
// Evidence: evidence/devnet/bot-soak.json. No cards except those shown, no balance of a bot.
import { Keypair } from "@solana/web3.js";
import { createHash } from "node:crypto";
import fs from "node:fs";
import {
  active, appendRun, base, books, type Books, clockOffset, decode, deployer, DIR, END_NAMES, errMsg, gameTable, type Hand, has, houseKey, isGameError, isNobody, ledgerKey, load, loadFile, log, NOBODY, observer, type Per, PER_CORE_VERSION,
  potOf, PROGRAM_ID, ROOT, seatsOf, sleep, STATE, STATE_NAMES, sum, type Table, TEE_URL, verifyTee, waitFor,
} from "./lib.ts";
import { outcome } from "./payout.ts";
import { botNames, readCounts, Stack } from "./stack.ts";

const mode = process.argv[2] ?? "drills", HANDS = Number(process.argv[3] ?? 50), BOTS = Number(process.argv[4] ?? 4), BACKUPS = ["crank-a", "crank-b"].slice(0, Number(process.argv[5] ?? 1)), names = botNames(BOTS);
const { keys, ix } = gameTable(), started = Date.now();
const stack = new Stack(`soak-${mode}`, { LIMIT_PER_WALLET: "20", LIMIT_PER_IP: "100", SPONSOR_HOURLY_CAP: "200" });
for (const f of fs.readdirSync(stack.dir)) if (/-counts\.json$|-limits\.json$/.test(f)) fs.rmSync(`${stack.dir}/${f}`);
const BOT_ENV = { SESSION_SECONDS: process.env.SOAK_SESSION_SECONDS ?? "1800", AUTH_SECONDS: process.env.SOAK_AUTH_SECONDS ?? "1200" };

const ev: any = {
  mode, program_id: PROGRAM_ID.toBase58(), binary_sha256: createHash("sha256").update(fs.readFileSync(`${ROOT}target/deploy/market_holdem.so`)).digest("hex"), table: keys.table.toBase58(), bots: BOTS,
  settings: { session_seconds: Number(BOT_ENV.SESSION_SECONDS), login_seconds: Number(BOT_ENV.AUTH_SECONDS), sponsor_limits: "raised for this run: all bots share one machine's address" }, conservation: [], hands: [], failures: [],
};
const D = await observer(deployer), stranger = await observer(Keypair.generate()), anon = await observer(null);
const people = await Promise.all(["player-a", "player-b"].map(async (n) => ({ per: await observer(load(n)), key: ledgerKey(load(n).publicKey) })));

// ---------- watching, from public state only ----------
interface Seen<T> { v: T; slot: number; at: number }
const hands: Seen<Hand>[] = [], tables: Seen<Table>[] = [], rakes: Seen<bigint>[] = [], waiting = new Set<() => void>();
function note<T>(list: Seen<T>[], v: T, slot: number) {
  list.push({ v, slot, at: Date.now() });
  list.sort((a, b) => a.slot - b.slot);
  if (list.length > 3_000) list.splice(0, 1_000);
  for (const f of waiting) f();
}
const asOf = <T>(list: Seen<T>[], slot: number) => list.filter((x) => x.slot <= slot).at(-1)!;
D.watch(keys.hand, (d, slot) => note(hands, decode("Hand", d), slot));
D.watch(keys.table, (d, slot) => note(tables, decode("Table", d), slot));
D.watch(houseKey, (d, slot) => note(rakes, decode("HouseLedger", d).accrued, slot));
/** The first hand state from `since` on for which `f` is true. */
async function state(what: string, f: (h: Hand) => boolean, ms: number, since = 0): Promise<Seen<Hand>> {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    const x = hands.find((y) => y.at >= since && f(y.v));
    if (x) return x;
    await new Promise<void>((r) => {
      const go = () => (waiting.delete(go), clearTimeout(t), r()), t = setTimeout(go, 500);
      waiting.add(go);
    });
  }
  const h = hands.at(-1)?.v;
  throw new Error(`waited ${ms / 1000} s for ${what}; the hand is ${h?.handNumber} in state ${h && STATE_NAMES[h.state]}`);
}
let offset = await clockOffset(D);

/** Follows hand `n` to its end and checks it. Never throws for a bad hand: it says so. */
async function follow(n: bigint) {
  const mine = () => hands.filter((x) => x.v.handNumber === n), r: any = { hand_number: n.toString(), problems: [] }, problem = (p: string) => r.problems.push(p);
  let end: Seen<Hand> | undefined;
  while (!end) {
    const last = hands.at(-1)!, now = (Date.now() + offset) / 1000;
    end = mine().find((x) => x.v.state === STATE.SETTLED);
    if (end) break;
    if (last.v.handNumber > n || mine().some((x, i, all) => i > 0 && x.v.state === STATE.WAITING && all[i - 1].v.state !== STATE.WAITING)) {
      problem("given up before the deal");
      return r;
    }
    if (last.v.handNumber === n && last.v.state !== STATE.WAITING && now > last.v.deadline + 30) {
      problem(`stuck in ${STATE_NAMES[last.v.state]}`);
      return r;
    }
    await sleep(100);
  }
  await sleep(600); // let the other subscriptions catch up
  const seen = mine(), seeding = seen.find((x) => x.v.state === STATE.SEEDING), dealt = seen.find((x) => x.v.state === STATE.BETTING), before = seen.filter((x) => x.slot < end.slot || x.v.state !== STATE.SETTLED).at(-1)!, R = end.v.lastResult;
  if (!dealt || before.v.state === STATE.SETTLED) return problem("not observed from its start"), r;
  const h = before.v, players = seatsOf(h.dealtIn), chips = (t: Table) => sum(players.map((s) => t.seats[s].stack));
  // Chips: what the dealt seats and the pot held at the deal is there at the end, plus rake.
  const at0 = asOf(tables, dealt.slot).v, at1 = asOf(tables, end.slot).v, accrued = asOf(rakes, end.slot).v - asOf(rakes, dealt.slot).v;
  if (chips(at0) + potOf(dealt.v) !== chips(at1) + potOf(end.v) + R.rake) problem("stacks + pot + rake do not reconcile");
  if (accrued !== R.rake) problem("the house did not get exactly the rake");
  if (R.pot !== R.rake + sum(R.payouts) + sum(R.refunds)) problem("the pot was not fully paid out");
  const mineOwn = outcome({ dealtIn: h.dealtIn, folded: h.folded, revealed: h.revealed, button: h.button, cards: h.cards, prices: h.prices, contributions: h.committedHand, locks: h.locks });
  const same = mineOwn.end === END_NAMES[R.end] && mineOwn.pot === R.pot && mineOwn.rake === R.rake && mineOwn.payouts.join() === R.payouts.join() && mineOwn.refunds.join() === R.refunds.join() && mineOwn.winners.join() === seatsOf(R.winners).join();
  if (!same) problem("the payout differs from the independent calculation");
  const captures = [0, 1, 2, 3].flatMap((i) => {
    const got = seen.findIndex((x) => x.v.prices[i] !== 0n), was = got > 0 ? seen[got - 1].v : null;
    return got < 0 ? [] : [{ publish_time_after_target_s: was?.state === STATE.CAPTURE ? h.publishTimes[i] - was.target : null, seen_after_target_ms: was?.state === STATE.CAPTURE ? Math.round(seen[got].at + offset - was.target * 1000) : null }];
  });
  const acted = stack.lines.filter((l) => l.event === "acted" && l.hand === n.toString());
  Object.assign(r, {
    end: END_NAMES[R.end], players: players.length, seconds: Math.round((end.at - (seeding ?? dealt).at) / 100) / 10, pot: R.pot.toString(), rake: R.rake.toString(), payouts: R.payouts.map(String), revealed_seats: seatsOf(R.revealed), public_locks: [...R.locks], // public only for revealed seats (the program writes 0 for the rest)
    prices: R.prices.map(String), shown_cards: Object.fromEntries(seatsOf(R.revealed).map((s) => [s, R.cards[s]])), vrf_requests: new Set(seen.filter((x) => x.v.state === STATE.DEALING).map((x) => x.v.requestNo)).size, captures,
    actions: acted.length, action_confirm_ms: acted.map((l) => l.confirm_ms), action_since_turn_ms: acted.map((l) => l.since_turn_ms), timed_out_turns: seen.filter((x, i) => i > 0 && seen[i - 1].v.actor !== NOBODY && x.v.lastActions[seen[i - 1].v.actor] & 0x80 && !(seen[i - 1].v.lastActions[seen[i - 1].v.actor] & 0x80)).length,
  });
  if (R.end === 3) r.void_reason = R.prices.some((p) => p === 0n) ? "a price was not captured in its window" : "nobody revealed";
  return r;
}

let outside: bigint | null = null;
async function conservation(when: string): Promise<Books> {
  const all = async () => [...(await Promise.all(people.map(async (p) => (await p.per.read("PlayerLedger", p.key))!.available))), ...(await Promise.all(names.map((n) => stack.audit(n))))];
  // Escrow also backs ledgers this run cannot read (the web burners since PtM A). The first
  // check measures that amount, once the readable ledgers hold still; every later check needs
  // escrow = visible + that same amount, so the run moves nothing unaccounted.
  if (outside === null) {
    const s = await books(D, keys, all);
    outside = BigInt(s.escrow) - [s.ledgers, s.stacks, s.pot, s.rake, s.unpaid_sweeps, s.abandoned].reduce((a, x) => a + BigInt(x), 0n);
    ev.outside_ledgers = { amount: outside.toString(), why: "escrow behind ledgers the soak cannot read (web burners, lost burners); measured at the start, held constant" };
  }
  const b = await books(D, keys, all, 0n, outside);
  // The sum of all ledgers is in the books; a single bot's balance is not.
  ev.conservation.push({ when, ...b });
  if (!b.equal) throw new Error(`the books do not balance ${when}`);
  return b;
}

/** With four seats dealt in: each owner reads their own cards and ledger, and nobody else's. */
async function privacy() {
  const h = (await state("a hand with every bot dealt in", (x) => x.state === STATE.BETTING && seatsOf(x.dealtIn).length === BOTS, 300_000, Date.now())).v;
  const table = (await D.read("Table", keys.table))!, wallets = names.map((n) => loadFile(`${DIR}/bots/${n}/wallet.json`));
  const views: [string, Per, number][] = [["stranger", stranger, -1], ["no_auth", anon, -1]];
  for (const w of wallets) views.push([`seat_${table.seats.findIndex((s) => s.wallet.equals(w.publicKey))}`, await observer(w), table.seats.findIndex((s) => s.wallet.equals(w.publicKey))]);
  const out: any = { hand_number: h.handNumber.toString(), seats_dealt_in: seatsOf(h.dealtIn).length, reads: {} };
  let wrong = 0;
  for (const [name, per, own] of views) {
    const row: any = (out.reads[name] = {});
    for (const s of seatsOf(h.dealtIn)) for (const [what, key] of [["cards", keys.cards[s]], ["entropy", keys.entropy[s]], ["ledger", ledgerKey(table.seats[s].wallet)]] as const) {
      const got = await per.access(key), want = s === own && what !== "entropy" ? "readable" : "nothing";
      row[`${what}_${s}`] = got;
      if (got !== want) wrong++;
    }
  }
  return { ...out, unexpected_answers: wrong, pass: wrong === 0 && out.seats_dealt_in === BOTS };
}

const sol = async () => ({ deployer: await base.balance(deployer.publicKey), sponsor: await base.balance(load("sponsor").publicKey) });
const solBefore = await sol();
async function start(cranks: string[]) {
  ev.per = { url: TEE_URL, version: (await D.call("getVersion")).core, attestation: (await verifyTee(TEE_URL)).status };
  if (ev.per.version !== PER_CORE_VERSION) throw new Error("unexpected validator version");
  stack.sponsor(), stack.health(), stack.signer(names);
  await Promise.all([stack.wait("sponsor", "listening", 60_000), stack.wait("bot-signer", "listening", 60_000)]);
  for (const c of cranks) stack.crank(c);
  await Promise.all(cranks.map((c) => stack.wait(c, "started", 60_000)));
  names.forEach((n, i) => stack.bot(n, i, BOT_ENV));
  await Promise.all(names.map((n) => stack.wait(n, "sat", 180_000).catch(async (e) => {
    if (!(await D.read("Table", keys.table))!.seats.some((s) => s.wallet.equals(loadFile(`${DIR}/bots/${n}/wallet.json`).publicKey))) throw e;
  })));
  log("seated");
}
const current = () => hands.at(-1)!.v.handNumber;
/** Steps that only a player or the oracle makes are not counted by the backups. */
function cranks(instances: string[]) {
  return Object.fromEntries(instances.map((i) => [i, readCounts(stack, i)]));
}
/** Waits long enough for a hand that is already running: the longest seen took 108 s. */
async function next(after: bigint, label = "") {
  const n = (await state("the next hand", (h) => h.handNumber > after && h.state !== STATE.WAITING, 240_000)).v.handNumber, r = await follow(n);
  log(`hand ${n}${label ? ` (${label})` : ""}: ${r.end ?? "-"} ${r.seconds ?? "-"} s, ${r.players ?? 0} players, ${r.problems.length ? "PROBLEM " + r.problems.join("; ") : "ok"}`);
  return { n, r };
}
const good = (r: any) => r.problems.length === 0;

// ---------- drills ----------
async function drills() {
  await start(["crank-a"]);
  await conservation("at the start");
  const d: any = (ev.drills = {});
  const seatOf = async (n: string) => (await D.read("Table", keys.table))!.seats.findIndex((s) => s.wallet.equals(loadFile(`${DIR}/bots/${n}/wallet.json`).publicKey));

  log("drill: privacy with every seat in");
  d.privacy = await privacy();

  log("drill: kill the crank backup in a hand");
  const atStart = current(), h = (await state("betting", (x) => x.handNumber > atStart && x.state === STATE.BETTING && x.street === 0, 180_000, Date.now())).v;
  await stack.kill("crank-a");
  d.kill_crank_backup = { killed_in: STATE_NAMES[h.state], hand: await follow(h.handNumber) };
  d.kill_crank_backup.next_hand_without_it = (await next(h.handNumber)).r;
  d.kill_crank_backup.pass = good(d.kill_crank_backup.hand) && good(d.kill_crank_backup.next_hand_without_it);
  let since = Date.now();
  stack.crank("crank-a");
  await stack.wait("crank-a", "started", 60_000, since);

  for (const [name, during] of [["kill_bot_in_betting", STATE.BETTING], ["kill_bot_in_reveal", STATE.REVEAL]] as const) {
    log("drill:", name);
    const r: any = (d[name] = { attempts: 0 });
    for (;;) {
      r.attempts++;
      const floor = current();
      // In Betting: the bot whose turn it is. In Reveal: one that has not revealed yet.
      const x = await state("the right moment", (y) => y.handNumber > floor && y.state === during && (during === STATE.REVEAL || y.street >= 1), 600_000, Date.now());
      const target = during === STATE.BETTING ? x.v.actor : seatsOf(active(x.v)).at(-1)!;
      const bot = names[(await Promise.all(names.map(seatOf))).indexOf(target)];
      await stack.kill(bot);
      const after = (await D.read("Hand", keys.hand))!;
      r.hand = await follow(x.v.handNumber);
      const restartedAt = Date.now();
      stack.bot(bot, target, BOT_ENV);
      const back = await state("the bot back in a hand", (y) => y.handNumber > x.v.handNumber && y.state === STATE.BETTING && has(y.dealtIn, target), 240_000, restartedAt);
      r.hand_after_restart = await follow(back.v.handNumber);
      const played = stack.lines.some((l) => l.process === bot && l.at > restartedAt && ["entropy", "acted", "revealed"].includes(l.event));
      Object.assign(r, { seat: target, back_after_s: Math.round((back.at - restartedAt) / 1000), bot_plays_again: played });
      if (during === STATE.REVEAL) {
        r.killed_before_it_revealed = !has(hands.filter((y) => y.v.handNumber === x.v.handNumber && y.v.state === STATE.REVEAL).at(-1)!.v.revealed, target) && !has(after.revealed, target);
        if (!r.killed_before_it_revealed && r.attempts < 5) continue;
      }
      r.pass = good(r.hand) && good(r.hand_after_restart) && played && r.killed_before_it_revealed !== false;
      break;
    }
  }

  log("drill: the host cancels the crank between hands");
  for (let i = 0; ; i++) {
    const old = (await D.read("Table", keys.table))!.crank, at = Date.now();
    const signature = await D.send([ix.cancelCrank(deployer.publicKey, old)]).then((x) => x.signature, (e) => {
      if (!isGameError(e, "WrongState") || i > 3_000) throw e;
      return null;
    });
    if (!signature) {
      await sleep(150);
      continue;
    }
    const from = current(), back = await waitFor(async () => {
      const c = (await D.read("Table", keys.table))!.crank;
      return !isNobody(c) && !c.equals(old);
    }, 30_000, 50);
    d.cancelled_crank = { cancel: signature, restored: !!back, restored_after_ms: Date.now() - at, restored_by_the_backup: !!stack.seen("crank-a", "crank_restored", at), next_hand: (await next(from)).r };
    d.cancelled_crank.pass = d.cancelled_crank.restored && d.cancelled_crank.restored_by_the_backup && good(d.cancelled_crank.next_hand);
    break;
  }

  log("drill: two crank backups");
  since = Date.now();
  stack.crank("crank-b");
  await stack.wait("crank-b", "started", 60_000, since);
  const two: any = (d.two_backups = { hands: [] });
  for (let n = current(), i = 0; i < 6; i++) {
    const x = await next(n, "two backups");
    two.hands.push(x.r);
    n = x.n;
  }
  await sleep(6_000);
  two.counts = cranks(["crank-a", "crank-b"]);
  two.pass = two.hands.every(good);
  await conservation("at the end");
  ev.pass = Object.values(d).every((x: any) => x.pass) && ev.conservation.every((b: Books) => b.equal);
}

// ---------- the long run ----------
async function run() {
  await start(BACKUPS);
  await conservation("at the start");
  let n = current(), row = 0;
  ev.target = HANDS;
  while (row < HANDS) {
    const x = await next(n, `${row + 1}/${HANDS}`);
    n = x.n;
    ev.hands.push(x.r);
    if (good(x.r)) row++;
    else {
      ev.failures.push({ after_hands_in_a_row: row, hand: x.r });
      row = 0;
      if (ev.failures.length >= 5) throw new Error("five failed hands; see failures");
    }
    if (row && row % 10 === 0) await conservation(`after ${row} hands in a row`);
    if (ev.hands.length % 10 === 0) offset = await clockOffset(D);
    ev.hands_in_a_row = row;
  }
  ev.health_at_the_end = await fetch("http://127.0.0.1:28789/health").then((r) => r.json());
  await sleep(6_000);
  ev.steps = cranks(BACKUPS);
  ev.renewals = { sessions: stack.lines.filter((l) => l.event === "session_renewed").length, logins: stack.lines.filter((l) => l.event === "login_renewed").length };
  ev.pass = row >= HANDS && ev.conservation.every((b: Books) => b.equal);
}

const spread = (xs: number[]) => {
  const s = xs.filter((x) => typeof x === "number").sort((a, b) => a - b), q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return s.length ? { count: s.length, median: q(0.5), p95: q(0.95), max: s.at(-1) } : null;
};
try {
  await (mode === "run" ? run() : drills());
} catch (e) {
  ev.failed = errMsg(e);
  ev.pass = false;
  log("FAILED", ev.failed);
} finally {
  const hs = mode === "run" ? ev.hands : [];
  if (hs.length) ev.summary = {
    ends: hs.reduce((a: any, h: any) => ((a[h.end ?? "failed"] = (a[h.end ?? "failed"] ?? 0) + 1), a), {}), hand_seconds: spread(hs.map((h: any) => h.seconds)), action_confirm_ms: spread(hs.flatMap((h: any) => h.action_confirm_ms ?? [])),
    action_since_turn_ms: spread(hs.flatMap((h: any) => h.action_since_turn_ms ?? [])), capture_seen_after_target_ms: spread(hs.flatMap((h: any) => (h.captures ?? []).map((c: any) => c.seen_after_target_ms))),
    capture_publish_after_target_s: hs.flatMap((h: any) => h.captures ?? []).reduce((a: any, c: any) => ((a[c.publish_time_after_target_s] = (a[c.publish_time_after_target_s] ?? 0) + 1), a), {}), timed_out_turns: hs.reduce((a: number, h: any) => a + (h.timed_out_turns ?? 0), 0),
  };
  ev.bot_events = stack.lines.reduce((a: any, l) => (/^bot-\d/.test(l.process) ? ((a[l.event] = (a[l.event] ?? 0) + 1), a) : a), {});
  ev.bot_retries = stack.lines.filter((l) => l.event === "retry").reduce((a: any, l) => ((a[l.reason] = (a[l.reason] ?? 0) + 1), a), {});
  // The bots leave first; then the backup has nothing to restore and the host may cancel.
  await stack.stopAll();
  const end: any = (ev.shut_down = {});
  try {
    const table = (await D.read("Table", keys.table))!;
    end.seats_taken = table.seats.filter((s) => !isNobody(s.wallet)).length;
    if (!isNobody(table.crank)) end.crank_cancelled = await waitFor(() => D.send([ix.cancelCrank(deployer.publicKey, table.crank)]).then((x) => x.signature), 90_000, 1_000);
    end.crank_left = !isNobody((await D.read("Table", keys.table))!.crank);
  } catch (e) {
    end.error = errMsg(e);
  }
  const after = await sol();
  ev.lamports_spent = { deployer: solBefore.deployer - after.deployer, sponsor: solBefore.sponsor - after.sponsor };
  ev.minutes = Math.round((Date.now() - started) / 6_000) / 10;
  appendRun("bot-soak.json", "Phase 7: bots on devnet and devnet-tee with the relayer around them. Every run is appended, failed ones too.", ev);
  log("pass:", ev.pass, JSON.stringify(ev.shut_down), JSON.stringify(ev.lamports_spent));
  process.exit(ev.pass ? 0 : 1);
}
