// C5: a player whose session lasts 90 s (a test-hook build only). When it runs out the
// table asks once, the player renews, and play goes on. Reuses browser B (funded private
// balance, not seated): its stored session is dropped from this test browser, so Play now
// makes a 90 s one. Needs the test relayer's LIMIT_PER_WALLET of 3 or more (sessions within the hour; 6 when other runs share the browser).
import type { Page } from "playwright";
import { HOUSE, APP, appendEvidence, closeBrowser, context, dealt, sleep, sol, watchConsole, saveBrowser } from "./lib.ts";
import * as P from "../devnet/lib.ts";

// SESSION_BROWSER picks the saved browser (default web-B): the sponsor allows three sessions per wallet per hour.
const BROWSER = process.env.SESSION_BROWSER ?? "web-B";
const ev: any = { browser: BROWSER }, before = await sol(), ctx = await context(`${P.DIR}/${BROWSER}.json`), page = await ctx.newPage(), errors = watchConsole(page, "C");
const attr = (k: string) => page.getByTestId("live-table").getAttribute(`data-${k}`);
let prompts = 0, shown = false, watching = true;
(async () => { while (watching) { const v = await page.getByTestId("banner-session").isVisible().catch(() => false); if (v && !shown) prompts++; shown = v; await sleep(300); } })();
let calling = true;
const autoCall = (p: Page) => (async () => { while (calling) { try { if ((await attr("turn")) === "1") await p.locator(".cbtn-call").click({ timeout: 2000 }); for (const b of ["banner-satout", "banner-short"]) if (await p.getByTestId(b).isVisible()) { if (b === "banner-short") ev.topped_up = true; await p.getByTestId(b).locator("button").click({ timeout: 2000 }); } } catch {} await sleep(300); } })();
try {
  await page.goto(APP);
  await page.evaluate(async () => {
    localStorage.setItem("bluffex.test.sessionSeconds", "90");
    // Drop this browser's stored sessions (they hold no funds) so a short one is made.
    const db: IDBDatabase = await new Promise((ok, no) => { const r = indexedDB.open("bluffex"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const store = db.transaction("keys", "readwrite").objectStore("keys");
    const keys: IDBValidKey[] = await new Promise((ok) => { const r = store.getAllKeys(); r.onsuccess = () => ok(r.result); });
    const tx = db.transaction("keys", "readwrite");
    for (const k of keys) if (String(k).startsWith("session:")) tx.objectStore("keys").delete(k);
    await new Promise((ok) => (tx.oncomplete = ok));
    db.close();
  });
  const t0 = Date.now();
  await page.getByTestId("play-now").click();
  await page.waitForURL(/\/t\/\d+/, { timeout: 120_000 });
  await dealt(page, 120_000);
  ev.seated_and_dealt_ms = Date.now() - t0;
  void autoCall(page);
  await page.getByTestId("banner-session").waitFor({ timeout: 150_000 });
  ev.prompt_after_ms = Date.now() - t0;
  await sleep(6_000); // it stays one prompt, not a new one each second
  ev.prompts_before_renew = prompts;
  await page.evaluate(() => localStorage.removeItem("bluffex.test.sessionSeconds")); // the renewal is a normal 24 h session
  const t1 = Date.now();
  await page.getByTestId("banner-session").locator("button").click();
  await page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-session") === "ok", null, { timeout: 90_000 });
  ev.renew_ms = Date.now() - t1;
  // Play goes on: a later hand in which this player is dealt and acts, seen on chain.
  const from = Number(await attr("hand"));
  await page.waitForFunction((h) => { const e = document.querySelector("[data-testid=live-table]"); return Number(e?.getAttribute("data-hand")) > h && document.querySelectorAll(".hero .hero-card").length === 2; }, from, { timeout: 180_000 });
  const hand = Number(await attr("hand"));
  await page.waitForFunction((h) => { const e = document.querySelector("[data-testid=live-table]"); return Number(e?.getAttribute("data-hand")) === h && !!e?.getAttribute("data-result"); }, hand, { timeout: 150_000 });
  const seat = Number(await attr("seat"));
  const chain = (await P.readTable(await P.observer(null), new P.TableKeys(BigInt(HOUSE)))).hand;
  ev.after_renew = { hand, seat, in_last_result: Number(chain.lastResult.handNumber) === hand, chain_kind_end: chain.lastResult.end };
  ev.prompts_total = prompts;
  ev.pass = ev.prompts_before_renew === 1 && ev.prompts_total === 1 && ev.renew_ms < 90_000 && ev.after_renew.in_last_result;
  // Leave so the house table is free.
  calling = false;
  for (let i = 0; i < 120 && (await attr("seat")) !== ""; i++) { const b = page.locator("button", { hasText: "Leave seat" }); if (await b.isEnabled().catch(() => false)) await b.click().catch(() => {}); await sleep(1000); }
  ev.left = (await attr("seat")) === "";
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
  ev.prompts_total = prompts;
  ev.console_errors = errors.slice(0, 10);
}
watching = false; calling = false;
await saveBrowser(ctx, `${P.DIR}/${BROWSER}.json`);
const end = await sol();
ev.lamports = { sponsor: before.sponsor - end.sponsor, faucet: before.faucet - end.faucet };
ev.test_settings = `browser ${BROWSER} reused; session length 90 s through the test hook; test relayer LIMIT_PER_WALLET of 3 or more (6 in the Phase 10 runs)`;
console.log(JSON.stringify(ev, null, 1));
appendEvidence("session_expiry", ev);
await ctx.close(); await closeBrowser();
process.exit(ev.pass ? 0 : 1);
