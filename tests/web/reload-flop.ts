// The lost-hand fix, on devnet in a real browser. Web-A reloads its page around the flop and
// acts before its cards are open; the read of its own HoleCards is held back until just after
// the click, so the click always comes first. Before the fix that sent a commitment that can never be opened and
// the seat was mucked. Checked for each such hand: the action lands, and at showdown the chain
// shows A's cards revealed. A calls or checks everything, so most hands get there.
// Never takes screenshots: cards are on screen.
import { APP, appendResult, closeBrowser, context, HOUSE, saveBrowser, sleep, watchConsole } from "./lib.ts";
import * as P from "../devnet/lib.ts";

const WANT = Number(process.env.RELOAD_HANDS ?? 2), HOLD_MS = 700, FILE = `${P.DIR}/web-A.json`;
const ev: any = { kind: "reload on the flop, act before the cards open, then reveal", table: HOUSE, held_back_ms_after_click: HOLD_MS, hands: [] };
const ctx = await context(FILE), page = await ctx.newPage(), errors = watchConsole(page, "A");
const keys = new P.TableKeys(BigInt(HOUSE)), anon = await P.observer(null);
const attr = (a: string) => page.getByTestId("live-table").getAttribute(`data-${a}`, { timeout: 5_000 }).catch(() => null);
const hand = async () => (await P.readTable(anon, keys)).hand;

let holding = false, clicked = false, held = 0;
const mine = new Set(keys.cards.map((k) => k.toBase58()));
await page.route(/devnet-tee\.magicblock\.app/, async (r) => {
  const q = r.request().postDataJSON?.() as { method?: string; params?: unknown[] } | null;
  if (holding && q?.method === "getAccountInfo" && mine.has(String(q.params?.[0]))) {
    held++;
    for (let i = 0; i < 300 && holding && !clicked; i++) await sleep(100);
    await sleep(HOLD_MS);
  }
  await r.continue().catch(() => {});
});

try {
  await page.goto(`${APP}/`);
  await page.getByTestId("play-now").click();
  await page.waitForURL(new RegExp(`/t/${HOUSE}$`), { timeout: 150_000 });
  await page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-seat"), null, { timeout: 60_000 });
  const seat = Number(await attr("seat"));
  let current: any = null;
  for (const end = Date.now() + 14 * 60_000; Date.now() < end && ev.hands.filter((h: any) => h.end === "showdown").length < WANT; await sleep(120)) {
    for (const id of ["banner-satout", "banner-short"]) {
      const b = page.getByTestId(id).getByRole("button");
      if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
    }
    const h = await hand().catch(() => null);
    if (!h) continue;
    if (current && h.lastResult.handNumber.toString() === current.hand) {
      const r = h.lastResult;
      Object.assign(current, { end: ["none", "showdown", "fold_win", "void"][r.end], a_revealed: P.has(r.revealed, seat), a_folded: P.has(h.folded, seat) });
      ev.hands.push(current);
      console.log(JSON.stringify(current));
      current = null;
      holding = false;
    }
    // Pre-flop betting is over: reload now, so the page comes back for the flop.
    if (!current && h.state === P.STATE.CAPTURE && h.street === 0 && P.has(h.dealtIn, seat) && !P.has(h.folded, seat)) {
      current = { hand: h.handNumber.toString(), clicked_before_cards: null, landed: null };
      holding = true;
      clicked = false;
      const t = Date.now();
      await page.reload();
      await page.getByTestId("live-table").waitFor({ timeout: 90_000 });
      current.table_back_ms = Date.now() - t;
    }
    if ((await attr("turn")) !== "1") continue;
    const first = current && current.landed === null && h.street === 1;
    if (first) current.clicked_before_cards = await page.evaluate(() => (window as any).__bluffexTest?.view()?.heroCards?.length !== 2); // the count only, never the cards
    const heldBefore = held;
    if (!(await page.locator(".cbtn-call").first().click({ timeout: 1_500 }).then(() => true, () => false))) continue;
    clicked = true;
    if (first) {
      const seen = await P.waitFor(async () => { const n = await hand(); return n.lockSeqs[0][seat] > h.lockSeqs[0][seat] && { zero: n.lockCommits[0][seat].every((b) => b === 0), clock: !!(n.lastActions[seat] & 0x80) }; }, 6_000, 100);
      Object.assign(current, { landed: !!seen && !seen.zero, card_reads_held: held, reads_held_after_click: held - heldBefore });
      holding = false;
    }
  }
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
}
await saveBrowser(ctx, FILE);
ev.console_errors = errors.slice(0, 10);
const shown = ev.hands.filter((h: any) => h.landed && h.end === "showdown");
ev.pass = !ev.failed && shown.length >= 1 && shown.some((h: any) => h.clicked_before_cards) && shown.every((h: any) => h.a_revealed);
console.log(JSON.stringify(ev, null, 1));
appendResult("reload_flop_then_reveal", ev);
await ctx.close(); await closeBrowser();
process.exit(ev.pass ? 0 : 1);
