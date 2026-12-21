// Play the Market, Phase B, on the practice table (local, no chain, no wallet, no private data):
//   1. the points meter shows "pts" for your own hand only (no opponent seat carries one);
//   2. the chart glows when the live price crosses OPEN (normal motion);
//   3. under reduced motion it never glows, while the price still crosses OPEN;
//   4. the OPEN tick is off by default and is a separate switch in Settings.
// Crossings are counted independently from the practice page's own price tape (test hook).
// Usage: APP_URL=http://localhost:3000 npx tsx chart.ts   (build with NEXT_PUBLIC_TEST_HOOKS=1)
import type { Page } from "playwright";
import { APP, appendEvidence, closeBrowser, launch } from "./lib.ts";

const ev: any = {};
const b = await launch();

/** Watches the page for `ms`: glows seen on the chart, and crossings of OPEN in the drawn feed.
 *  Plays the practice hero (check or call) so it stays dealt in. */
async function watch(page: Page, ms: number) {
  let glows = 0, crossings = 0, last = "", side = 0, sawPoints = false, opponentMeters = 0;
  for (const end = Date.now() + ms; Date.now() < end; ) {
    const s = await page.evaluate(() => ({
      cross: document.querySelector(".mchart-plot")?.getAttribute("data-cross") ?? "",
      v: (window as any).__bluffexTest?.practice?.() ?? null,
      meter: document.querySelector("[data-testid=hero-points],[data-testid=dock-points]")?.textContent ?? "",
      opp: document.querySelectorAll(".pod [data-testid=hero-points], .mpod [data-testid=dock-points], .pod .hero-pts").length,
      turn: !!document.querySelector(".hero.is-turn"),
      back: Array.from(document.querySelectorAll(".cbtn-call")).some((b) => b.textContent?.includes("back")),
    }));
    if (s.cross && s.cross !== last) glows++;
    last = s.cross;
    if (s.v?.p0 && s.v.price) {
      const now = s.v.price > s.v.p0 ? 1 : s.v.price < s.v.p0 ? -1 : 0;
      if (now !== 0 && side !== 0 && now !== side) crossings++;
      if (now !== 0) side = now;
    } else side = 0;
    sawPoints ||= /pts/.test(s.meter);
    opponentMeters = Math.max(opponentMeters, s.opp);
    if (s.turn || s.back) await page.locator(".cbtn-call").click({ timeout: 1000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 60));
  }
  return { glows, crossings, saw_points: sawPoints, opponent_meters: opponentMeters };
}

try {
  for (const [name, reducedMotion] of [["normal_motion", "no-preference"], ["reduced_motion", "reduce"]] as const) {
    const c = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion });
    const p = await c.newPage();
    await p.goto(`${APP}/play?seats=4`);
    await p.locator(".mchart-plot").waitFor({ timeout: 30_000 });
    const r = await watch(p, 75_000);
    ev[name] = r;
    await c.close();
  }
  ev.normal_motion.pass = ev.normal_motion.glows > 0 && ev.normal_motion.saw_points && ev.normal_motion.opponent_meters === 0;
  ev.reduced_motion.pass = ev.reduced_motion.glows === 0 && ev.reduced_motion.crossings > 0;

  // The tick: off in a new browser, its own switch, remembered once turned on.
  const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await c.newPage();
  await p.goto(`${APP}/play?seats=2`);
  await p.getByRole("button", { name: /settings/i }).first().click();
  const box = p.getByTestId("cross-tick");
  await box.waitFor({ timeout: 10_000 });
  const offByDefault = !(await box.isChecked());
  const soundOff = !(await p.getByLabel("Sound on").isChecked());
  await box.check();
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("mh.audio") ?? "{}").crossTick === true);
  ev.tick = { off_by_default: offByDefault, sound_off_by_default: soundOff, remembered_when_on: saved, pass: offByDefault && soundOff && saved };
  await c.close();
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
}
await closeBrowser();
ev.pass = !ev.failed && ev.normal_motion?.pass && ev.reduced_motion?.pass && ev.tick?.pass;
console.log(JSON.stringify(ev, null, 1));
appendEvidence("ptm_chart", ev);
process.exit(ev.pass ? 0 : 1);
