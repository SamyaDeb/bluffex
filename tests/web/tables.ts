// C6: browser A leaves the house table and creates a table; browser B opens its link, both sit and
// play one hand; both leave and A closes the table (its crank stops with it).
// C7: A withdraws from the wallet page and the tokens arrive in its wallet.
import type { Page } from "playwright";
import { HOUSE, APP, appendEvidence, closeBrowser, context, dealt, sleep, sol, watchConsole, saveBrowser } from "./lib.ts";
import * as P from "../devnet/lib.ts";

const ev: any = { create: {}, withdraw: {} }, before = await sol();
const A = await context(`${P.DIR}/web-A.json`), B = await context(`${P.DIR}/web-B.json`);
const a = await A.newPage(), b = await B.newPage(), errors = [...watchConsole(a, "A"), ...watchConsole(b, "B")];
const attr = (p: Page, k: string) => p.getByTestId("live-table").getAttribute(`data-${k}`);
const waitAttr = (p: Page, k: string, f: string, timeout = 120_000) => p.waitForFunction(([k, f]) => new Function("v", `return ${f}`)(document.querySelector("[data-testid=live-table]")?.getAttribute(`data-${k}`)), [k, f] as const, { timeout });
async function leave(p: Page) {
  if ((await attr(p, "seat")) === "") return;
  for (let i = 0; i < 180; i++) {
    const btn = p.locator("button", { hasText: "Leave seat" });
    if (await btn.isEnabled().catch(() => false)) { await btn.click().catch(() => {}); }
    if ((await attr(p, "seat")) === "") return;
    await sleep(1_000);
  }
  throw new Error("could not leave");
}
function autoCall(p: Page) {
  let on = true;
  (async () => { while (on) { try { if ((await attr(p, "turn")) === "1") await p.locator(".cbtn-call").click({ timeout: 2000 }); } catch {} await sleep(250); } })();
  return () => (on = false);
}
let id: string | null = null;
try {
  // Both leave the house table (they may be sat out from the earlier run).
  await Promise.all([a.goto(`${APP}/t/${HOUSE}`), b.goto(`${APP}/t/${HOUSE}`)]);
  await Promise.all([waitAttr(a, "connection", 'v==="ok"', 30_000), waitAttr(b, "connection", 'v==="ok"', 30_000)]);
  await Promise.all([leave(a), leave(b)]);

  // C6: create.
  await a.goto(`${APP}/create`);
  const t0 = Date.now();
  await a.getByTestId("create-table").click();
  await a.locator("[data-testid=table-link], .live-error").first().waitFor({ timeout: 120_000 });
  if (await a.locator(".live-error").count()) throw new Error(`create refused: ${(await a.locator(".live-error").first().textContent())?.slice(0, 120)}`);
  ev.create.ms = Date.now() - t0;
  id = await a.getByTestId("table-link").getAttribute("data-table");
  const link = await a.locator(".live-made input").inputValue();
  ev.create.link_holds_only_id = link === `${APP}/t/${id}`;
  ev.create.steps_ms = Object.fromEntries(await a.$$eval("[data-step]", (els) => els.map((e) => [e.getAttribute("data-step"), Number(e.getAttribute("data-ms"))])));
  const table = (await P.readTable(await P.observer(null), new P.TableKeys(BigInt(id!)))).table;
  ev.create.permissions = table.permissions;
  ev.create.host_is_a = table.host.toBase58() === (await a.evaluate(() => (window as any).__bluffexTest?.wallet?.() ?? null)) || "checked separately";

  // Both open the link and sit.
  await a.goto(link);
  await b.goto(link);
  for (const p of [a, b]) {
    await p.getByTestId("join-table").click({ timeout: 30_000 });
    await waitAttr(p, "seat", 'v!==""', 90_000);
  }
  const stops = [autoCall(a), autoCall(b)];
  await Promise.all([dealt(a, 120_000), dealt(b, 120_000)]);
  const hand = Number(await attr(a, "hand"));
  await Promise.all([a, b].map((p) => p.waitForFunction((h) => { const e = document.querySelector("[data-testid=live-table]"); return Number(e?.getAttribute("data-hand")) === h && !!e?.getAttribute("data-result"); }, hand, { timeout: 150_000 })));
  const chain = (await P.readTable(await P.observer(null), new P.TableKeys(BigInt(id!)))).hand.lastResult;
  const kind = chain.end === 3 ? "void" : chain.end === 2 ? "foldWin" : P.seatsOf(chain.winners).length > 1 ? "split" : "showdown";
  ev.create.hand = { number: hand, chain_kind: kind, a: await attr(a, "result"), b: await attr(b, "result"), match: (await attr(a, "result")) === kind && (await attr(b, "result")) === kind && Number(chain.handNumber) === hand };
  stops.forEach((s) => s());
  await Promise.all([leave(a), leave(b)]);
  // Leaving opens the offer to withdraw, over the page; put it away as a player would.
  await a.getByTestId("withdraw-dialog").waitFor({ timeout: 15_000 }).then(() => a.keyboard.press("Escape"), () => {});
  await a.getByTestId("close-table").click({ timeout: 30_000 });
  await a.waitForURL(/\/lobby/, { timeout: 30_000 });
  const after = (await P.readTable(await P.observer(null), new P.TableKeys(BigInt(id!)))).table;
  ev.create.closed = after.closed;
  ev.create.crank_left = !P.isNobody(after.crank);
  ev.create.pass = ev.create.link_holds_only_id && ev.create.permissions === 255 && ev.create.hand.match && ev.create.closed && !ev.create.crank_left;

  // C7: withdraw 5 test USDC.
  await a.goto(`${APP}/wallet`);
  await a.waitForFunction(() => /\d/.test(document.querySelector("[data-testid=wallet-tokens]")?.textContent ?? ""), null, { timeout: 30_000 });
  await a.waitForFunction(() => /\d/.test(document.querySelector("[data-testid=private-balance]")?.textContent ?? ""), null, { timeout: 30_000 });
  const tokensBefore = await a.getByTestId("wallet-tokens").textContent();
  await a.getByLabel("Amount").fill("5");
  const t1 = Date.now();
  await a.getByTestId("withdraw").click();
  await a.getByTestId("wallet-msg").waitFor({ timeout: 120_000 });
  ev.withdraw.ms = Date.now() - t1;
  ev.withdraw.message_ok = /Withdrawn/.test((await a.getByTestId("wallet-msg").textContent()) ?? "");
  ev.withdraw.signature = ((await a.getByTestId("wallet-msg").textContent()) ?? "").match(/Paid in (\w+)/)?.[1] ?? null; // prefix only
  ev.withdraw.tokens_before = tokensBefore;
  // the page re-reads the wallet after the payment lands; give it the time withdraw.ts gives
  await a.waitForFunction((b) => document.querySelector("[data-testid=wallet-tokens]")?.textContent !== b, tokensBefore, { timeout: 30_000 }).catch(() => {});
  ev.withdraw.tokens_after = await a.getByTestId("wallet-tokens").textContent();
  const n = (s: string | null) => Number((s ?? "").replace(/[^\d.]/g, ""));
  ev.withdraw.arrived = Math.abs(n(ev.withdraw.tokens_after) - n(tokensBefore) - 5) < 1e-6;
  ev.withdraw.pass = ev.withdraw.message_ok && ev.withdraw.arrived;
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
  ev.console_errors = errors.slice(0, 10);
  // where A's page stood (step names and states, and any shown error; nothing private)
  ev.failed_at = { url: a.url().replace(APP, ""), steps: await a.$$eval("[data-step]", (els) => els.map((e) => `${e.getAttribute("data-step")}:${e.getAttribute("data-state")}`)).catch(() => []), error: (await a.locator(".live-error").allTextContents().catch(() => [])).map((t) => t.slice(0, 200)) };
}
ev.table = id;
await saveBrowser(A, `${P.DIR}/web-A.json`);
await saveBrowser(B, `${P.DIR}/web-B.json`);
const end = await sol();
ev.lamports = { sponsor: before.sponsor - end.sponsor, faucet: before.faucet - end.faucet };
ev.pass = !ev.failed && ev.create.pass && ev.withdraw.pass;
console.log(JSON.stringify(ev, null, 1));
appendEvidence("create_join_withdraw", ev);
await A.close(); await B.close(); await closeBrowser();
process.exit(ev.pass ? 0 : 1);
