// Two wallets with no SOL play on devnet-tee: a showdown, a fold win on the flop, a hand
// where player B never acts, and one where nobody reveals. Then B goes idle until it is
// sat out. Only the crank and the two clients take part. In the first hand the host tries
// to stop the crank. Then both leave, A withdraws, the rake is swept, and every chip is
// accounted for.
// Evidence: counts, amounts, timings and signatures. Cards appear only if the hand showed
// them publicly.
import { Keypair, PublicKey } from "@solana/web3.js";
import { createHash } from "node:crypto";
import fs from "node:fs";
import {
  type ActionKind, appendRun, ataKey, base, books, custody, decode, decodeCrank, deployer, END_NAMES, errMsg, gameTable, type Hand, has, houseVaultKey, isGameError, isNobody, keypairSigner, ledgerKey, load, log, mintKey,
  ms, nextNonce, NOBODY, observer, onBase, type OpenedHand, type Per, PER_CORE_VERSION, Player, PROGRAM_ID, QUEUE, randomBytes, readTable, ROOT, SealKey, session as sessionKeys, sessionTokenKey, sleep, STATE, state, sum, sweepKey,
  TEE_URL, USDC, waitFor, withdrawalKey,
} from "./lib.ts";

interface Who { name: string; seat: number; wallet: Keypair; session: Keypair; W: Per; X: Per; player: Player; opened?: OpenedHand }
const { keys: t, ix } = gameTable(), payer = deployer.publicKey, PLANS = ["showdown", "fold_win", "b_never_acts", "nobody_reveals"] as const;
const ev: any = {
  program_id: PROGRAM_ID.toBase58(), binary_sha256: createHash("sha256").update(fs.readFileSync(`${ROOT}target/deploy/market_holdem.so`)).digest("hex"), client: "packages/protocol", cluster: "devnet", per: TEE_URL,
  table: t.table.toBase58(), mint: state.mint, relayer: "none: only the Hydra crank and the two clients", hands: [],
};
const D = await observer(deployer), stranger = await observer(Keypair.generate()), anon = await observer(null);
ev.per_version = await D.call("getVersion");
if (ev.per_version.core !== PER_CORE_VERSION) throw new Error("unexpected validator version");
const ps: Who[] = [];
for (const [i, file] of ["player-a", "player-b"].entries()) {
  const wallet = load(file), session = Keypair.generate(), X = await observer(session);
  ps.push({ name: "AB"[i], seat: i, wallet, session, W: await observer(wallet), X, player: new Player(X, wallet.publicKey, t.id, QUEUE, SealKey.generate()) });
}
const conservation = (unpaidSweeps = 0n) => books(D, t, () => Promise.all(ps.map(async (p) => (await p.W.read("PlayerLedger", ledgerKey(p.wallet.publicKey)))!.available)), unpaidSweeps);
const tableNow = async () => (await readTable(D, t)).table;

async function play(plan: (typeof PLANS)[number], n: bigint) {
  const r: any = { plan, hand_number: n.toString(), action_ms: [], errors: [] }, times: Record<string, number> = {}, done = new Set<string>(), work: Promise<unknown>[] = [], queue: Hand[] = [];
  let last: Hand | undefined;
  const close = D.watch(t.hand, (d) => queue.push(decode("Hand", d)));
  const once = (k: string, f: () => Promise<unknown>) => {
    if (done.has(k)) return;
    done.add(k);
    work.push(f().catch((e) => r.errors.push(`${k}: ${errMsg(e)}`)));
  };
  const end = ms() + 180_000;
  while (ms() < end) {
    const h = queue.shift();
    if (!h) {
      await sleep(3);
      continue;
    }
    if (h.handNumber !== n) continue;
    last = h;
    const at = ms();
    if (h.state === STATE.SEEDING) {
      times.seeding ??= at;
      for (const p of ps) once("entropy" + p.name, () => p.player.submitEntropy(p.seat, h));
    }
    if (h.state === STATE.DEALING) times[`request${h.requestNo}`] ??= at;
    if (h.state === STATE.BETTING && h.street === 0 && !times.dealt) {
      times.dealt = at;
      Object.assign(r, { button: h.button, request_to_deal_ms_seen_by_client: at - times[`request${h.requestNo}`], vrf_requests: Object.keys(times).filter((k) => k.startsWith("request")).length });
      for (const p of ps) once("open" + p.name, async () => {
        const got = await p.player.openCards(p.seat, h);
        if (!got) throw new Error("the player could not open their own cards");
        p.opened = got;
        (r.opened_own_cards ??= []).push(p.name);
      });
      if (plan === "showdown") once("host", async () => (r.host_during_the_hand = await hostTries()));
      once("privacy", async () => (r.reads_during_hand = await privacy()));
    }
    if (h.state === STATE.BETTING && h.actor !== NOBODY) {
      const p = ps[h.actor], owes = h.currentBet > h.committedRound[p.seat];
      if (!(plan === "b_never_acts" && p.name === "B")) once(`act:${h.street}:${h.betsThisRound}:${h.actor}:${h.acted}`, async () => {
        let a: ActionKind = owes ? "call" : "check";
        if (plan === "fold_win" && h.street === 1) a = owes ? "fold" : "bet";
        if (plan === "showdown" && h.street === 1 && !owes) a = "bet";
        r.action_ms.push((await p.player.act(h, a, p.opened ?? null)).ms);
        (r.actions ??= []).push(`${p.name} ${a} on street ${h.street}`);
      });
    }
    if (h.state === STATE.REVEAL && plan !== "nobody_reveals") for (const p of ps) if (!(plan === "b_never_acts" && p.name === "B") && !has(h.folded, p.seat))
      once("reveal" + p.name, () => p.player.reveal(p.seat, h, p.opened!));
    if (h.state === STATE.SETTLED) break;
  }
  close();
  await Promise.all(work);
  if (last?.state !== STATE.SETTLED) throw new Error(`hand stuck in state ${last?.state} on street ${last?.street}: ${JSON.stringify(r.errors)}`);
  const R = last.lastResult, two = (x: bigint[]) => x.slice(0, 2).map(String), seats = (mask: number) => [0, 1].filter((s) => has(mask, s)), final = last;
  r.captures = final.prices.map((p, i) => (p ? { price: p.toString(), publish_time_minus_previous: i ? final.publishTimes[i] - final.publishTimes[i - 1] : null } : null));
  Object.assign(r, {
    end: END_NAMES[R.end], pot: R.pot.toString(), rake: R.rake.toString(), contributions: two(R.contributions), payouts: two(R.payouts), refunds: two(R.refunds), revealed_seats: seats(R.revealed),
    shown_cards: [0, 1].map((s) => (has(R.revealed, s) ? R.cards[s] : "never shown")), winners: seats(R.winners),
    shown_cards_are_what_the_players_opened: [0, 1].every((s) => !has(R.revealed, s) || String(R.cards[s]) === String(ps[s].opened!.cards)),
    pot_balances: R.pot === R.rake + sum([...R.payouts, ...R.refunds]), conservation: await conservation(),
  });
  for (const p of ps) await p.player.recordResult(final).catch((e) => r.errors.push("record " + errMsg(e)));
  r.result_in_private_history = (await ps[0].player.ledger()).history.some((x) => x.handNumber === n);
  r.seconds = Math.round((ms() - times.seeding) / 100) / 10;
  ev.hands.push(r);
  log(JSON.stringify(r, null, 1));
}

/** The host is also the admin. In a hand, neither may touch the crank (G22). */
async function hostTries() {
  const live = (await tableNow()).crank, out: any = {};
  for (const [name, i] of [["cancel_crank", ix.cancelCrank(payer, live)], ["schedule", ix.schedule(payer, randomBytes(32), live)]] as const) out[name] = await D.send([i]).then(() => "ACCEPTED", (e) => e.name);
  out.crank_unchanged = (await tableNow()).crank.equals(live);
  out.pass = out.cancel_crank === "WrongState" && out.schedule === "WrongState" && out.crank_unchanged;
  return out;
}

/** B stays seated but submits no entropy. A keeps trying to play. */
async function idle() {
  const r: any = { windows: [] }, seen = new Set<bigint>(), end = ms() + 60_000;
  await comeBack();
  while (ms() < end) {
    const { hand: h, table: T } = await readTable(D, t);
    if (h.state === STATE.SEEDING && !has(h.submitted, 0) && has(h.eligible, 0) && !seen.has(h.handNumber)) {
      seen.add(h.handNumber);
      await ps[0].player.submitEntropy(0, h);
      r.windows.push({ hand_number: h.handNumber.toString(), missed_before: T.seats[1].missed });
    }
    if (T.seats[1].satOut) {
      r.sat_out_after_windows = r.windows.length;
      r.player_a_sat_out = T.seats[0].satOut;
      break;
    }
    await sleep(150);
  }
  r.pass = r.sat_out_after_windows === 2 && r.player_a_sat_out === false;
  return r;
}

/** A seat that was sat out (by timeouts) chooses to play on. */
async function comeBack() {
  const T = await tableNow();
  for (const p of ps) if (T.seats[p.seat].satOut) {
    await p.player.sitIn(p.seat);
    (ev.sat_in_again ??= []).push(p.name);
  }
}

async function cancelBetweenHands(live: PublicKey) {
  for (let i = 0; ; i++) try {
    return (await D.send([ix.cancelCrank(payer, live)])).signature;
  } catch (e) {
    if (i > 150 || !isGameError(e, "WrongState")) throw e;
    await sleep(1000);
  }
}

/** Everyone but the owner must get nothing. Only yes, no or error leaves this function. */
async function privacy() {
  const out: any = {}, [a, b] = ps, views: [string, Per][] = [["owner_session", a.X], ["player_B_wallet", b.W], ["player_B_session", b.X], ["stranger", stranger], ["no_auth", anon]];
  for (const [what, key] of [["cards_of_A", t.cards[0]], ["entropy_of_A", t.entropy[0]], ["ledger_of_A", ledgerKey(a.wallet.publicKey)]] as [string, PublicKey][])
    out[what] = Object.fromEntries(await Promise.all(views.map(async ([n, o]) => [n, await o.access(key)])));
  out.pass = out.cards_of_A.owner_session === "readable" && Object.values(out).every((m: any) => ["player_B_wallet", "player_B_session", "stranger", "no_auth"].every((n) => m[n] === "nothing"));
  return out;
}

let crank: PublicKey | null = null;
try {
  // Sessions: created on base, then registered on the PER by the wallet.
  for (const p of ps) {
    const w = p.wallet.publicKey, s = p.session.publicKey;
    await onBase([sessionKeys.create(w, s, payer, Math.floor(Date.now() / 1000) + 3600)], [p.wallet, p.session]);
    const t0 = ms();
    await waitFor(() => D.account(sessionTokenKey(s, w)), 30_000, 50);
    (ev.session_token_visible_on_per_ms ??= []).push(ms() - t0);
    const l = (await p.W.read("PlayerLedger", ledgerKey(w)))!, seated = !isNobody(l.table);
    await p.W.send([custody.setSessionViewer(w, s, seated ? { keys: t, seat: l.seat } : null)]);
    if (seated) await p.player.leave(l.seat); // left over from an interrupted run
  }
  ev.start = await conservation();
  log("start", ev.start);
  for (const p of ps) await p.player.sit(p.seat);
  const first = await readTable(D, t), old = first.table.crank;
  ev.schedule = (await ps[0].X.send([ix.ensureCrank(ps[0].session.publicKey, randomBytes(32), isNobody(old) ? null : old)])).signature;
  crank = (await tableNow()).crank;
  log("crank", ev.schedule);
  for (const [i, plan] of PLANS.entries()) {
    await comeBack();
    await play(plan, first.hand.handNumber + BigInt(i) + 1n);
  }
  ev.idle = await idle();
  log("idle", ev.idle);
  const c = await D.account(crank);
  ev.crank_calls = c ? Number(decodeCrank(c.data).executed) : null;
  for (const p of ps) await p.player.leave(p.seat);
  ev.after_leaving = await conservation();

  // Withdrawal: the wallet signs, not the session.
  const a = ps[0], w = a.wallet.publicKey, mint = mintKey(), amount = 10n * USDC, nonce = nextNonce(), ata = ataKey(w, mint), before = await base.tokens(ata);
  await onBase([custody.initWithdrawal(w, payer, nonce), custody.delegateWithdrawal(w, payer, nonce)], [a.wallet]);
  if (!(await waitFor(() => D.account(withdrawalKey(w, nonce)), 30_000))) throw new Error("request not on the PER");
  const t0 = ms(), filled = await a.W.send([custody.requestWithdrawal(w, nonce, amount)]);
  if (!(await waitFor(async () => (await base.owner(withdrawalKey(w, nonce)))?.equals(PROGRAM_ID), 60_000, 700))) throw new Error("the request never came back to base");
  const back = ms() - t0, paid = await onBase([custody.payWithdrawal(w, mint, nonce)]);
  const second = await onBase([custody.payWithdrawal(w, mint, nonce)]).then(() => "PAID TWICE", (e) => (isGameError(e, "AlreadyPaid") ? "rejected" : errMsg(e)));
  ev.withdrawal = { amount: amount.toString(), request: filled.signature, back_on_base_ms: back, pay: paid, wallet_gained: ((await base.tokens(ata)) - before).toString(), second_pay: second };

  // Rake: escrow to the house vault, with the books balanced at every step.
  const sn = nextNonce(), vault0 = await base.tokens(houseVaultKey), s: any = { before: await conservation() };
  ev.sweep = s;
  await onBase([custody.initSweep(payer, sn), custody.delegateSweep(payer, sn)]);
  if (!(await waitFor(() => D.account(sweepKey(sn)), 30_000))) throw new Error("sweep not on the PER");
  s.fill = (await D.send([custody.sweepRake(payer, sn)])).signature;
  if (!(await waitFor(async () => (await base.owner(sweepKey(sn)))?.equals(PROGRAM_ID), 60_000, 700))) throw new Error("the sweep never came back to base");
  s.filled_not_paid = await conservation(BigInt(s.before.rake));
  s.pay = await onBase([custody.paySweep(sn)]);
  s.second_pay = await onBase([custody.paySweep(sn)]).then(() => "PAID TWICE", (e) => (isGameError(e, "AlreadyPaid") ? "rejected" : errMsg(e)));
  s.after = await conservation();
  s.vault_gained = ((await base.tokens(houseVaultKey)) - vault0).toString();
  s.pass = s.before.equal && s.filled_not_paid.equal && s.after.equal && s.after.rake === "0" && s.vault_gained === s.before.rake && s.second_pay === "rejected";
  ev.end = await conservation();
  const none = ev.hands[3];
  none.void_with_full_refund = none.end === "void" && none.rake === "0" && none.refunds.join() === none.contributions.join() && none.payouts.every((x: string) => x === "0") && none.revealed_seats.length === 0;
  ev.pass = ev.hands.length === 4 && none.void_with_full_refund && ev.hands[0].host_during_the_hand?.pass === true && ev.idle.pass && s.pass && ev.end.equal && ev.withdrawal.wallet_gained === amount.toString() && second === "rejected" &&
    ev.hands.every((h: any) => h.conservation.equal && h.pot_balances && h.reads_during_hand?.pass && h.errors.length === 0);
} catch (e) {
  ev.failed = errMsg(e);
  console.error("FAILED", ev.failed);
} finally {
  if (crank) await cancelBetweenHands(crank).then((x) => (ev.crank_cancelled = x), (e) => log("cancel failed", errMsg(e)));
  appendRun("first-hand.json", "Phase 6, game program on devnet and devnet-tee. Every run is appended.", ev);
  log("pass:", ev.pass ?? false);
  process.exit(0);
}
