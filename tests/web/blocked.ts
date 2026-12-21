// C4 on its own: browser A (saved storage, already seated) loses the private rollup. The
// banner shows, actions turn off, nothing new appears, and it recovers. The whole browser
// goes offline, which also closes sockets that were already open (blocking routes does not).
import { HOUSE, APP, appendEvidence, closeBrowser, context, sleep, watchConsole } from "./lib.ts";
import * as P from "../devnet/lib.ts";

const ev: any = {}, ctx = await context(`${P.DIR}/web-A.json`), page = await ctx.newPage(), errors = watchConsole(page, "A");
const view = () => page.evaluate(() => (window as any).__bluffexTest.view());
const attr = (a: string) => page.getByTestId("live-table").getAttribute(`data-${a}`);
const pick = (v: any) => ({ hand: v.handNumber, stage: v.stage, street: v.street, actor: v.actor, pot: v.pot, seats: v.seats.map((s: any) => s && [s.stack, s.status, s.committed]) });
try {
  await page.goto(`${APP}/t/${HOUSE}`);
  await page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-connection") === "ok", null, { timeout: 30_000 });
  await sleep(3_000);
  await ctx.setOffline(true);
  await ctx.route(/magicblock\.app/, (r) => r.abort());
  const t0 = Date.now();
  ev.banner_after_ms = await page.getByTestId("banner-unreachable").waitFor({ timeout: 20_000 }).then(() => Date.now() - t0, () => null);
  await sleep(1_500); // the queue may still play states that arrived before the cut
  const a = pick(await view());
  await sleep(10_000);
  const b = pick(await view()), v = await view();
  ev.actions_off = v.heroLegal === null;
  ev.no_fake_state = JSON.stringify(a) === JSON.stringify(b);
  if (!ev.no_fake_state) ev.changed = { before: a, after: b };
  ev.connection_while_blocked = await attr("connection");
  await ctx.unrouteAll();
  await ctx.setOffline(false);
  const t1 = Date.now();
  ev.recovered_ms = await page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-connection") === "ok", null, { timeout: 60_000 }).then(() => Date.now() - t1, () => null);
  await sleep(2_000);
  const chain = await P.readTable(await P.observer(null), new P.TableKeys(BigInt(HOUSE)));
  ev.view_hand_after = Number(await attr("hand"));
  ev.chain_hand_after = Number(chain.hand.handNumber);
  ev.view_rebuilt = Math.abs(ev.view_hand_after - ev.chain_hand_after) <= 1;
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
}
ev.console_errors = errors.length;
ev.pass = !ev.failed && ev.banner_after_ms !== null && ev.actions_off && ev.no_fake_state && ev.recovered_ms !== null && ev.view_rebuilt;
console.log(JSON.stringify(ev, null, 1));
appendEvidence("per_blocked", ev);
await ctx.close(); await closeBrowser();
process.exit(ev.pass ? 0 : 1);
