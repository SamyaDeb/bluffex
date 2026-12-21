// One bot: one process, wallet, session key, sealing key and seat. It reads its own cards
// and public state, and shares nothing with other bots. Its logs say what everybody can
// see anyway: never cards, balances, or why it acted.
import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import {
  asSession, type ActionKind, Base, betweenHands, decode, decodeFeed, fromBase64, type Hand, has, instructionName, isNobody, keypairSigner, ledgerKey, legalActions, needsCards, type OpenedHand, Per, Player, recoverChoices, RelayerClient,
  SealKey, sessionTokenKey, sleep, SOL_USD_FEED, STATE, type TableSnapshot, TableInstructions, TableKeys, toBase64, WalletFlows, waitFor, decodeSessionToken,
} from "@bluffex/protocol";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { env, envNumber, logger, readKey, reason, startUp, urls, writeFile } from "./common.ts";
import { decide, lockChoice } from "./strategy.ts";

const DIR = env("BOT_DIR"), NAME = env("BOT_NAME", path.basename(DIR)), TABLE = BigInt(env("BOT_TABLE")), DEPOSIT = BigInt(Math.round(envNumber("BOT_DEPOSIT_USDC", 100))) * 1_000_000n;
const SESSION_SECONDS = envNumber("SESSION_SECONDS", 6 * 3600), AUTH_SECONDS = envNumber("AUTH_SECONDS", 12 * 3600);
// House tables: at most this many bots at one table, so the other seats stay free for
// people; and by default bots sit only while a person is seated, and leave after the hand
// once nobody is (doc 04). The soak sets 4 and 0.
const MAX_BOTS = envNumber("BOT_MAX_PER_TABLE", 2), ONLY_WITH_HUMANS = env("BOT_ONLY_WITH_HUMANS", "1") !== "0";
const THINK_MS = [1_000, 3_000] as const, log = logger(NAME);
fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });

// ---------- what must survive a restart ----------
const file = (name: string) => path.join(DIR, name);
const saveKey = (name: string, k: Keypair) => writeFile(file(name), JSON.stringify([...k.secretKey]));
function keep(name: string, make: () => Uint8Array): Uint8Array {
  if (!fs.existsSync(file(name))) writeFile(file(name), JSON.stringify([...make()]));
  if (fs.statSync(file(name)).mode & 0o077) throw new Error(`others may read ${name}`);
  return Uint8Array.from(JSON.parse(fs.readFileSync(file(name), "utf8")));
}
const wallet = Keypair.fromSecretKey(keep("wallet.json", () => Keypair.generate().secretKey));
const seal = SealKey.fromSecret(keep("seal.json", () => SealKey.generate().exportSecret())); // without it the bot cannot open its cards

const base = new Base(urls().base), config = await startUp(base, [wallet]), keys = new TableKeys(TABLE);
const walletView = await Per.connect(urls().per, keypairSigner(wallet));
const flows = new WalletFlows(walletView, base, new RelayerClient(env("FAUCET_URL", "http://127.0.0.1:8787"), env("SPONSOR_URL", "http://127.0.0.1:8788")), config.mint);
const nonce = () => BigInt(Date.now()) * 1_000n + BigInt(Math.floor(Math.random() * 1_000)); // unique per wallet is enough

// ---------- session keys and tokens ----------
interface Session { key: Keypair; per: Per; player: Player; validUntil: number; loginAt: number }
let session: Session, next: Promise<Session> | null = null;

async function openSession(key: Keypair, validUntil: number): Promise<Session> {
  const per = await Per.connect(urls().per, keypairSigner(key));
  return { key, per, player: new Player(per, wallet.publicKey, TABLE, config.oracleQueue, seal), validUntil, loginAt: Date.now() };
}
/** A new key and its token on base. Takes seconds, so it happens beside the game. */
async function prepareSession(): Promise<Session> {
  const key = Keypair.generate(), validUntil = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  saveKey("session-next.json", key);
  await flows.createSession(keypairSigner(key), validUntil);
  return openSession(key, validUntil);
}
async function useSession(s: Session) {
  await flows.useSession(s.key.publicKey, TABLE);
  fs.renameSync(file("session-next.json"), file("session.json"));
  session = s;
}
/** The stored key that the ledger knows, if its token still lasts a while. */
async function resumeSession(): Promise<boolean> {
  const known = (await walletView.read("PlayerLedger", ledgerKey(wallet.publicKey)))!.session;
  for (const name of ["session.json", "session-next.json"]) {
    if (!fs.existsSync(file(name))) continue;
    const key = readKey(file(name));
    if (!key.publicKey.equals(known)) continue;
    const token = await base.account(sessionTokenKey(key.publicKey, wallet.publicKey)), validUntil = token ? decodeSessionToken(token.data).validUntil : 0;
    if (validUntil < Date.now() / 1000 + 120) continue;
    if (name !== "session.json") fs.renameSync(file(name), file("session.json"));
    session = await openSession(key, validUntil);
    return true;
  }
  return false;
}
/** Both renewals end between hands, well before anything runs out. */
async function renew(free: boolean) {
  const left = session.validUntil - Date.now() / 1000;
  if (!next && left < Math.max(SESSION_SECONDS / 4, 300)) {
    next = prepareSession();
    next.catch((e) => {
      log("session_renewal_failed", { reason: reason(e) });
      setTimeout(() => (next = null), 20_000);
    });
  }
  if (!free) return;
  const ready = next && (await Promise.race([next.catch(() => null), sleep(0).then(() => null)]));
  if (ready) {
    await useSession(ready);
    next = null;
    watchHand();
    log("session_renewed");
  }
  if (Date.now() - session.loginAt > AUTH_SECONDS * 1000) {
    await Promise.all([session.per.renew(), walletView.renew()]);
    session.loginAt = Date.now();
    log("login_renewed");
  }
}

// ---------- the table ----------
let latest: Hand | null = null, stopWatching = () => {}, wake = () => {};
function watchHand() {
  stopWatching();
  stopWatching = session.per.watch(keys.hand, (d) => {
    latest = decode("Hand", d);
    wake();
  });
}
const changed = (ms: number) => Promise.race([new Promise<void>((r) => (wake = r)), sleep(ms)]);

/** The operator's signature comes from another process; this one never sees that key. */
async function sitAsBot(seat: number) {
  const { blockhash } = (await session.per.call("getLatestBlockhash", [{ commitment: "confirmed" }])).value;
  const ask = JSON.stringify({ wallet: wallet.publicKey.toBase58(), session: session.key.publicKey.toBase58(), table: TABLE.toString(), seat, sealKey: toBase64(seal.publicKey), blockhash });
  const answer = await new Promise<string>((ok, no) => {
    let text = "";
    const c = net.connect(env("BOT_SIGNER_SOCKET"), () => c.write(ask + "\n"));
    c.setTimeout(5_000, () => c.destroy(new Error("signer timeout")));
    c.on("data", (d) => (text += d)).on("end", () => ok(text)).on("error", no);
  });
  const tx = Transaction.from(Buffer.from(fromBase64(JSON.parse(answer).transaction)));
  const expected = new TableInstructions(keys, config.oracleQueue).sitBot(seat, asSession(session.key.publicKey, wallet.publicKey), wallet.publicKey, seal.publicKey, config.botOperator);
  if (tx.instructions.length !== 1 || instructionName(tx.instructions[0]) !== "sit_bot" || !tx.instructions[0].data.equals(expected.data) || !tx.instructions[0].keys.every((k, i) => k.pubkey.equals(expected.keys[i].pubkey))) throw new Error("the signer sent something else");
  tx.partialSign(session.key);
  await session.per.submit(tx);
  if (!(await waitFor(async () => (await session.player.snapshot()).table.seats[seat].wallet.equals(wallet.publicKey), 10_000, 100))) throw new Error("not seen in the seat");
  log("sat", { seat });
}

let cards: { hand: bigint; opened: OpenedHand } | null = null, bluffed = -1n, recorded = -1n, leaving = false;
/** Cash Out: this hand's choice per street, decided once so a second action on the same
 *  street repeats it, and the lock price once locked. Only this bot's own cards and the
 *  public prices go in; nothing about it is logged. */
let locks: { hand: bigint; choice: [number | null, number | null]; price: bigint | null } = { hand: -1n, choice: [null, null], price: null };

async function turn(h: Hand, snapshot: TableSnapshot, seat: number) {
  const seenAt = Date.now();
  await sleep(THINK_MS[0] + Math.random() * (THINK_MS[1] - THINK_MS[0]));
  let now = latest ?? h;
  const over = () => now.handNumber !== h.handNumber || now.street !== h.street || now.actor !== seat || now.state !== STATE.BETTING;
  if (over()) return;
  // On the flop and turn an action made without the salt could never be revealed.
  if (needsCards(now, "check") && cards?.hand !== now.handNumber) {
    const opened = await session.player.openCardsBy(seat, now, Date.now() + 1_500, () => ((now = latest ?? now), over()));
    now = latest ?? now;
    if (over()) return;
    // Still closed: sends nothing and looks again, while its clock runs. A clock check counts
    // as a hold, so the hand can still be shown if the cards open later.
    if (!opened) return log("cannot_open_cards", { hand: now.handNumber.toString() });
    cards = { hand: now.handNumber, opened };
  }
  // Without its cards (it should not happen) the bot only checks or folds, preflop and river.
  let action: ActionKind = legalActions(snapshot.table, now, seat).check ? "check" : "fold";
  let lock = 0;
  if (cards?.hand === now.handNumber) {
    if (locks.hand !== now.handNumber) locks = { hand: now.handNumber, choice: [null, null], price: null };
    if (now.street === 1 || now.street === 2) {
      const k = now.street - 1;
      locks.choice[k] ??= lockChoice({ cards: cards.opened.cards, street: now.street, p0: now.prices[0], price: now.prices[now.street] });
      lock = locks.choice[k]!;
    }
    // Where it stands cashed out: the stored commitments (the clock may have replaced one with
    // zeros), with this action's own choice on the current street. The earliest lock counts.
    const held = recoverChoices(keys.table, now, seat, cards.opened.salt) ?? [0, 0];
    const flop = now.street === 1 ? lock : held[0], turn = now.street === 2 ? lock : held[1];
    locks.price = flop ? now.prices[1] : turn ? now.prices[2] : null;
    const feed = now.prices[0] ? await session.per.account(SOL_USD_FEED).catch(() => null) : null;
    const choice = decide({ cards: cards.opened.cards, legal: legalActions(snapshot.table, now, seat), p0: now.prices[0], live: feed && decodeFeed(feed.data).price, bluffed: bluffed === now.handNumber, locked: locks.price, street: now.street });
    if (choice.bluff) bluffed = now.handNumber;
    action = choice.action;
  }
  // The commitment goes with every action, lock or hold alike (doc 03, "Cash Out").
  const landed = await session.player.act(now, action, cards?.hand === now.handNumber ? cards.opened : null, lock);
  log("acted", { hand: now.handNumber.toString(), street: now.street, action, confirm_ms: landed.ms, since_turn_ms: Date.now() - seenAt });
}

/** One look at the table, and at most one thing done about it. True if more may follow at once. */
async function step(): Promise<boolean> {
  const s = await session.player.snapshot(), h = s.hand, hand = h.handNumber.toString();
  const seat = s.table.seats.findIndex((x) => x.wallet.equals(wallet.publicKey)), idle = betweenHands(h);
  // A person who is sat out does not keep the bots playing (they could sit there for good).
  const taken = s.table.seats.filter((x) => !isNobody(x.wallet)), bots = taken.filter((x) => x.isBot).length, humans = taken.filter((x) => !x.isBot && !x.satOut).length;
  if (seat < 0) {
    if (leaving || bots >= MAX_BOTS || (ONLY_WITH_HUMANS && humans === 0)) return false;
    await renew(true);
    const free = s.table.seats.map((x, i) => ({ x, i })).filter(({ x }) => isNobody(x.wallet));
    const want = envNumber("BOT_SEAT", 0);
    const at = free.find(({ i }) => i === want) ?? free[0];
    if (at && s.table.botsAllowed && !s.table.closed) await sitAsBot(at.i);
    return !!at;
  }
  // Two bots that sat at once can pass the cap: the one in the highest seat goes.
  const extra = bots > MAX_BOTS && s.table.seats.findLastIndex((x) => x.isBot && !isNobody(x.wallet)) === seat;
  const me = s.table.seats[seat], inHand = !idle && has(h.dealtIn, seat) && h.state >= STATE.BETTING;

  if (h.state === STATE.SEEDING && has(h.eligible, seat) && !has(h.submitted, seat)) {
    // Before the entropy goes in is still "between hands" for this seat.
    if (leaving) return session.player.leave(seat).then(() => (log("left", { seat }), false));
    await session.player.submitEntropy(seat, h);
    log("entropy", { hand });
    return true;
  }
  if (inHand && !has(h.folded, seat) && cards?.hand !== h.handNumber) {
    const opened = await session.player.openCards(seat, h);
    if (opened) cards = { hand: h.handNumber, opened };
    else log("cannot_open_cards", { hand });
  }
  if (h.state === STATE.BETTING && h.actor === seat) return turn(h, s, seat).then(() => true);
  if (h.state === STATE.REVEAL && inHand && !has(h.folded, seat) && !has(h.revealed, seat) && cards?.hand === h.handNumber) {
    await session.player.reveal(seat, h, cards.opened);
    log("revealed", { hand });
    return true;
  }
  if (!idle) return renew(false).then(() => false);

  const result = h.lastResult;
  if (has(result.dealtIn, seat) && result.players[seat].equals(wallet.publicKey) && recorded !== result.handNumber) {
    recorded = result.handNumber; // try once: a missing line in the history costs nothing
    await session.player.recordResult(h).catch((e) => log("record_failed", { hand, reason: reason(e) }));
    return true;
  }
  const otherKey = !me.sealKey.every((b, i) => b === seal.publicKey[i]), alone = ONLY_WITH_HUMANS && humans === 0;
  if (leaving || otherKey || extra || alone) {
    await session.player.leave(seat);
    log("left", { seat, ...(alone ? { why: "no person at the table" } : extra ? { why: "too many bots" } : {}) });
    return !leaving && !alone;
  }
  await renew(true);
  if (me.stack < s.table.limits.minToDeal) {
    const { available } = await session.player.ledger();
    if (available < s.table.limits.stack) return bankroll().then(() => false);
    await session.player.topUp(seat);
    log("topped_up", { seat });
    return true;
  }
  if (me.satOut) {
    await session.player.sitIn(seat);
    log("sat_in", { seat });
    return true;
  }
  return false;
}

let lastDeposit = 0;
/** Moves more test USDC from the wallet to the ledger, if there is any. */
async function bankroll(now = false) {
  if (!now && Date.now() - lastDeposit < 60_000) return;
  lastDeposit = Date.now();
  const have = await flows.tokens();
  if (have === 0n) return log("needs_test_usdc");
  await flows.deposit(have < DEPOSIT ? have : DEPOSIT, nonce());
  log("deposited");
}

// ---------- start ----------
log("starting", { wallet: wallet.publicKey.toBase58(), table: TABLE.toString(), session_seconds: SESSION_SECONDS });
/** Every step can be repeated, so a busy RPC only costs time. */
async function persist(what: string, f: () => Promise<unknown>) {
  for (let i = 0; ; i++) try {
    return void (await f());
  } catch (e) {
    log("start_retry", { what, reason: reason(e) });
    if (i === 8) throw e;
    await sleep(2_000 * (i + 1));
  }
}
const first = Keypair.generate(); // never used: it has no token
await persist("ledger", () => flows.openLedger(first.publicKey));
await persist("session", async () => {
  if (!(await resumeSession())) await useSession(await prepareSession());
});
await persist("deposit", async () => {
  const l = await session.player.ledger();
  if (isNobody(l.table) && l.available < 60_000_000n) await bankroll(true);
});
watchHand();

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => {
  leaving = true; // plays the hand to its end first
  wake();
});
// For the soak test, which adds up the whole books (G18): the parent process, and only it,
// may ask what this bot reads in its own ledger. The number is never logged.
process.on("message", async (m: { audit?: number }) => {
  if (m?.audit === undefined) return;
  const l = await session.player.ledger().catch(() => null);
  process.send?.({ audit: m.audit, available: l?.available.toString() ?? null });
});

log("ready");
for (let failures = 0; ; ) {
  let more = false;
  try {
    more = await step();
    failures = 0;
    if (leaving && !more) {
      const { table } = await session!.player.snapshot();
      if (!table.seats.some((x) => x.wallet.equals(wallet.publicKey))) break;
    }
  } catch (e) {
    log("retry", { reason: reason(e) });
    await sleep(Math.min(250 * 2 ** failures++, 4_000));
    more = true;
  }
  if (!more) await changed(1_000);
}
log("stopped");
process.exit(0);
