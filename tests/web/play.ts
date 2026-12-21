// C2 two browsers play a hand to showdown and both show the on-chain result; C8 browser B
// never receives A's cards or ledger; C3 reload mid-hand; C4 PER blocked; and Play now
// says "full" while A, B and the two house bots fill the house table. Needs a build with
// NEXT_PUBLIC_TEST_HOOKS=1. Private bytes stay in this process's memory and are never printed.
import type { BrowserContext, Page } from "playwright";
import { HOUSE, APP, appendEvidence, closeBrowser, context, dealt, sleep, sol, watchConsole, saveBrowser } from "./lib.ts";
import * as P from "../devnet/lib.ts";

const ev: any = {}, before = await sol(), errors: string[] = [];
const attr = (p: Page, a: string) => p.getByTestId("live-table").getAttribute(`data-${a}`);
const hook = <T,>(p: Page, f: string, arg?: unknown): Promise<T> => p.evaluate(([f, arg]) => (window as any).__bluffexTest[f as string](arg), [f, arg] as const);
/** Checks or calls whenever it is this page's turn: both people stay in to the showdown. */
function autoCall(p: Page) {
  let on = true;
  (async () => {
    while (on) {
      try {
        if ((await attr(p, "turn")) === "1") await p.locator(".cbtn-call").click({ timeout: 2000 });
      } catch {}
      await sleep(250);
    }
  })();
  return () => (on = false);
}
async function playNow(ctx: BrowserContext, name: string) {
  const page = await ctx.newPage();
  errors.push(...watchConsole(page, name));
  await page.goto(APP);
  const t = Date.now();
  await page.getByTestId("play-now").click();
  await page.waitForURL(new RegExp(`/t/${HOUSE}$`), { timeout: 120_000 });
  await page.getByTestId("live-table").waitFor();
  await page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-seat") !== "", null, { timeout: 30_000 });
  return { page, seatedMs: Date.now() - t };
}

// B's traffic, all of it, kept in memory.
const seenByB: string[] = [];
const A = await context(), B = await context();
B.on("response", async (r) => { try { if (/magicblock|devnet|127\.0\.0\.1/.test(r.url())) seenByB.push(await r.text()); } catch {} });
B.on("page", (p) => p.on("websocket", (ws) => ws.on("framereceived", (f) => seenByB.push(String(f.payload)))));

try {
  const [a, b] = await Promise.all([playNow(A, "A"), playNow(B, "B")]);
  ev.seated_ms = { A: a.seatedMs, B: b.seatedMs };
  ev.seats = { A: Number(await attr(a.page, "seat")), B: Number(await attr(b.page, "seat")) };

  // The house table is full now (A, B and two bots): a third browser is told so, before anything is spent.
  const C = await context(), c = await C.newPage();
  await c.goto(`${APP}/live`);
  ev.house_full = await c.getByTestId("house-full").waitFor({ timeout: 30_000 }).then(() => "shown, nothing spent", () => "NOT SHOWN");
  await C.close();

  // A hand in which both are dealt in.
  const stops = [autoCall(a.page), autoCall(b.page)];
  await Promise.all([dealt(a.page, 120_000), dealt(b.page, 120_000)]);
  const hand = Number(await attr(a.page, "hand"));
  ev.hand = hand;

  // C8: A's private bytes, held here only to search B's traffic for them.
  const mine = await hook<{ cards: string | null; ledger: string | null }>(a.page, "privateBytes");
  const where = await hook<{ cards: string; ledger: string }>(a.page, "privateAddresses");
  const bView = await hook<any>(b.page, "view");
  ev.privacy = {
    a_private_bytes_read_by_a: !!mine?.cards && !!mine?.ledger,
    b_reads_a_cards: await hook(b.page, "access", where.cards),
    b_reads_a_ledger: await hook(b.page, "access", where.ledger),
    b_view_shows_a_cards_before_showdown: bView.seats[ev.seats.A]?.revealed !== null,
  };

  // C3: reload A in the middle of the hand.
  await a.page.waitForFunction(() => ["betting", "window"].includes(document.querySelector("[data-testid=live-table]")?.getAttribute("data-stage") ?? ""), null, { timeout: 60_000 });
  const stageBefore = await attr(a.page, "stage"), t0 = Date.now();
  stops[0]();
  await a.page.reload();
  await dealt(a.page, 30_000);
  const after = await hook<any>(a.page, "view");
  ev.reload = {
    stage_before: stageBefore, back_in_ms: Date.now() - t0, same_hand: after.handNumber === hand, cards_back: after.heroCards?.length === 2,
    timer_back: after.actor === null || typeof after.actionDeadline === "number", seat_back: after.heroSeat === ev.seats.A,
  };
  stops[0] = autoCall(a.page);

  // C2: both show the on-chain result of this hand.
  const settled = (p: Page) => p.waitForFunction((h) => { const e = document.querySelector("[data-testid=live-table]"); return Number(e?.getAttribute("data-hand")) === h && !!e?.getAttribute("data-result"); }, hand, { timeout: 150_000 });
  await Promise.all([settled(a.page), settled(b.page)]);
  const per = await P.observer(null), chain = (await P.readTable(per, new P.TableKeys(BigInt(HOUSE)))).hand.lastResult;
  const kind = chain.end === 3 ? "void" : chain.end === 2 ? "foldWin" : P.seatsOf(chain.winners).length > 1 ? "split" : "showdown";
  ev.result = {
    chain: { hand: Number(chain.handNumber), kind, winners: P.seatsOf(chain.winners).join(","), revealed: P.seatsOf(chain.revealed).join(",") },
    A: { kind: await attr(a.page, "result"), winners: await attr(a.page, "winners") },
    B: { kind: await attr(b.page, "result"), winners: await attr(b.page, "winners") },
  };
  ev.result.both_match_chain = Number(chain.handNumber) === hand && [ev.result.A, ev.result.B].every((x: any) => x.kind === kind && x.winners === ev.result.chain.winners);
  ev.result.showdown = kind === "showdown" || kind === "split";
  // Play the Market A: "Pot paid on-chain" in both browsers, linking the public Hand account.
  const handAccount = new P.TableKeys(BigInt(HOUSE)).hand.toBase58();
  const chip = async (p: Page) => {
    const c = p.getByTestId("settle-chip");
    await c.waitFor({ timeout: 15_000 });
    const href = (await p.getByTestId("settle-link").getAttribute("href")) ?? "";
    return { hand: Number(await c.getAttribute("data-hand")), says_paid: /Pot paid on-chain|Refunded on-chain/.test((await c.textContent()) ?? ""), links_hand_account: href.includes(`/address/${handAccount}`) && href.includes("customUrl=") && !href.includes("token") };
  };
  ev.settle_chip = { A: await chip(a.page).catch((e) => String(e).slice(0, 120)), B: await chip(b.page).catch((e) => String(e).slice(0, 120)) };
  ev.settle_chip.pass = [ev.settle_chip.A, ev.settle_chip.B].every((x: any) => x?.hand === hand && x.says_paid && x.links_hand_account);

  // C8 again, over everything B received during the hand.
  const all = seenByB.join("\n");
  ev.privacy.b_traffic_messages = seenByB.length;
  ev.privacy.b_traffic_holds_a_cards_account = !!mine?.cards && all.includes(mine.cards);
  ev.privacy.b_traffic_holds_a_ledger_account = !!mine?.ledger && all.includes(mine.ledger);
  ev.privacy.pass = ev.privacy.a_private_bytes_read_by_a && ev.privacy.b_reads_a_cards === "nothing" && ev.privacy.b_reads_a_ledger === "nothing" && !ev.privacy.b_view_shows_a_cards_before_showdown && !ev.privacy.b_traffic_holds_a_cards_account && !ev.privacy.b_traffic_holds_a_ledger_account;

  // C4: A's browser loses the PER, then gets it back. As in blocked.ts the whole browser goes
  // offline: blocking routes alone leaves sockets that are already open running, so the table
  // kept updating and this check could never pass (Phase 8 and 9).
  await A.setOffline(true);
  await A.route(/magicblock\.app/, (r) => r.abort());
  const blockedAt = Date.now();
  const banner = await a.page.getByTestId("banner-unreachable").waitFor({ timeout: 20_000 }).then(() => Date.now() - blockedAt, () => null);
  await sleep(1_500); // the queue may still play states that arrived before the cut
  const frozen = await hook<any>(a.page, "view");
  await sleep(8_000);
  const stillFrozen = await hook<any>(a.page, "view");
  ev.per_blocked = {
    banner_after_ms: banner,
    actions_off: stillFrozen.heroLegal === null,
    no_fake_state: frozen.handNumber === stillFrozen.handNumber && frozen.stage === stillFrozen.stage && frozen.street === stillFrozen.street,
  };
  await A.unrouteAll({ behavior: "ignoreErrors" });
  await A.setOffline(false);
  const freed = Date.now();
  await a.page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-connection") === "ok", null, { timeout: 60_000 }).then(() => (ev.per_blocked.recovered_ms = Date.now() - freed), () => (ev.per_blocked.recovered_ms = null));
  await sleep(2_000);
  const chainNow = (await P.readTable(per, new P.TableKeys(BigInt(HOUSE)))).hand.handNumber;
  ev.per_blocked.view_rebuilt = Math.abs(Number(await attr(a.page, "hand")) - Number(chainNow)) <= 1;
  ev.per_blocked.pass = banner !== null && ev.per_blocked.actions_off && ev.per_blocked.no_fake_state && ev.per_blocked.recovered_ms !== null && ev.per_blocked.view_rebuilt;

  stops.forEach((s) => s());
  ev.wallets = { A: await hook(a.page, "wallet"), B: await hook(b.page, "wallet") };
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
  ev.console_errors = errors.slice(0, 10);
}
// Save both browsers (IndexedDB included) for the later runs, also after a failure: their
// burners hold test USDC and their keys live only there. The files stay outside the repo, and
// saveBrowser keeps any other wallet it would replace.
for (const [ctx, f] of [[A, "web-A"], [B, "web-B"]] as const) await saveBrowser(ctx, `${P.DIR}/${f}.json`).catch((e) => (ev[`save_${f}`] = String(e).slice(0, 120)));
const fs = await import("node:fs");
for (const f of ["web-A.json", "web-B.json"]) if (fs.existsSync(`${P.DIR}/${f}`)) fs.chmodSync(`${P.DIR}/${f}`, 0o600);
const end = await sol();
ev.lamports = { sponsor: before.sponsor - end.sponsor, faucet: before.faucet - end.faucet };
ev.pass = !ev.failed && ev.house_full === "shown, nothing spent" && ev.settle_chip?.pass && ev.result?.both_match_chain && ev.result?.showdown && ev.privacy?.pass && ev.reload?.same_hand && ev.reload?.cards_back && ev.per_blocked?.pass;
console.log(JSON.stringify(ev, null, 1));
appendEvidence("two_browsers", ev);
await A.close(); await B.close(); await closeBrowser();
process.exit(ev.pass ? 0 : 1);
