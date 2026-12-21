// Play the Market Phase D, carry-over fix 6: the a11y checks of a seated player, on the
// controls that only show once you sit (a11y.ts covers the pages a visitor sees).
//   1. Practice table (offline, no wallet): the Cash Out switch on the flop or turn. axe with
//      the WCAG 2.1 A and AA rules, scoped to the switch; then by keyboard: Tab reaches it,
//      Space flips aria-checked, and the hint is its description.
//   2. Live seat (A11Y_LIVE=1, web-A, needs the Cash Out program on devnet): the withdraw
//      dialog, the receipt after a 1 test USDC withdraw, and the Cash Out switch. axe only:
//      no screenshots or pixel reads, because hole cards may be on screen.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import type { Page } from "playwright";
import { APP, appendEvidence, closeBrowser, context, launch, sleep, watchConsole } from "./lib.ts";
import { NAME_SHIM } from "./layout.ts";

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const ev: any = {};

/** axe on one part of the page; returns the rules it broke, with the elements. */
async function axe(page: Page, selector: string) {
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ content: AXE });
  return page.evaluate(
    async ({ selector, tags }) => {
      const el = document.querySelector(selector);
      if (!el) return { checked: 0, violations: [{ rule: "element gone before axe ran", impact: null, nodes: [selector] }] };
      const r = await (window as any).axe.run(el, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations", "passes"] });
      return { checked: r.passes.length + r.violations.length, violations: r.violations.map((v: any) => ({ rule: v.id, impact: v.impact, nodes: v.nodes.map((n: any) => String(n.target?.[0] ?? "")).slice(0, 4) })) };
    },
    { selector, tags: TAGS },
  );
}

/** Waits for the Cash Out switch on your own turn (flop or turn): it then stays up until you
 *  act. Calls or checks on other streets to stay in. */
async function reachSwitch(page: Page, minutes: number) {
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; ) {
    const up = await page.getByTestId("cashout-toggle").isVisible().catch(() => false);
    const mine = (await page.locator(".hero.is-turn, .mt-dock.is-turn").count()) > 0;
    if (up && mine) return true;
    if (up) {
      await sleep(150); // flop or turn, someone else acting: wait for your turn
      continue;
    }
    for (const id of ["banner-satout", "banner-short"]) {
      const btn = page.getByTestId(id).getByRole("button");
      if (await btn.isVisible().catch(() => false)) await btn.click().catch(() => {});
    }
    const call = page.locator(".is-turn .cbtn-call, .mt-dock.is-turn .cbtn-call").first();
    if (await call.isEnabled().catch(() => false)) await call.click({ timeout: 1500 }).catch(() => {});
    await sleep(250);
  }
  return false;
}

/** The switch by keyboard: focus by Tab, Space flips it, the hint describes it. Leaves it off. */
async function keyboardSwitch(page: Page) {
  const sw = page.getByTestId("cashout-toggle");
  page.setDefaultTimeout(3000); // the switch leaves with the street: fail fast, try next turn
  const r: any = { reached_by_tab: false };
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (let i = 0; i < 40 && !r.reached_by_tab; i++) {
    await page.keyboard.press("Tab");
    r.reached_by_tab = await sw.evaluate((el) => el === document.activeElement).catch(() => false);
  }
  r.role = await sw.getAttribute("role");
  r.before = await sw.getAttribute("aria-checked");
  if (r.reached_by_tab) await page.keyboard.press("Space");
  else await sw.click();
  await sleep(200);
  r.after = await sw.getAttribute("aria-checked");
  const hint = await sw.getAttribute("aria-describedby");
  r.hint = hint ? ((await page.locator(`[id="${hint}"]`).textContent()) ?? "").trim() : null;
  r.focus_ring = await sw.evaluate((el) => {
    const s = getComputedStyle(el);
    return (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2) || (s.boxShadow !== "none" && s.boxShadow !== "");
  });
  if (r.after === "true") await sw.click(); // back to hold: the hand plays on unchanged
  r.pass = r.role === "switch" && r.before === "false" && r.after === "true" && !!r.hint && /next action/.test(r.hint) && r.reached_by_tab && r.focus_ring;
  return r;
}

const b = await launch();
try {
  // ---- 1. practice: the Cash Out switch, desktop and phone ----
  ev.practice = {};
  for (const sz of [{ name: "desktop", width: 1440, height: 900 }, { name: "phone", width: 390, height: 844 }]) {
    const ctx = await b.newContext({ viewport: { width: sz.width, height: sz.height }, reducedMotion: "reduce" });
    await ctx.addInitScript(NAME_SHIM);
    await ctx.route(/^(?!http:\/\/(localhost|127\.0\.0\.1))/, (r) => r.abort()); // no chain here
    const page = await ctx.newPage();
    await page.goto(`${APP}/play?seats=2`);
    await page.addScriptTag({ content: AXE }); // before the hand: injecting it takes longer than your clock
    const r: any = { reached: false, axe_tries: 0 };
    // The switch goes away when the street ends; if it went before axe finished, try on your next turn.
    for (; r.axe_tries < 3 && !(r.axe?.checked > 0); ) {
      r.axe_tries++;
      r.reached = await reachSwitch(page, 3);
      if (!r.reached) break;
      r.axe = await axe(page, "[data-testid=cashout]");
    }
    // the same for the keyboard check: Tab through the page can outlast your 6 s clock
    for (r.keyboard_tries = 0; r.reached && r.keyboard_tries < 3 && !r.keyboard?.pass; ) {
      r.keyboard_tries++;
      if (!(await reachSwitch(page, 3))) break;
      r.keyboard = await keyboardSwitch(page).catch((e) => ({ pass: false, gone: String((e as Error).message).split("\n")[0].slice(0, 120) }));
    }
    r.pass = r.reached && r.axe?.checked > 0 && r.axe.violations.length === 0 && !!r.keyboard?.pass;
    ev.practice[sz.name] = r;
    await ctx.close();
  }

  // ---- 2. live seat: withdraw dialog, receipt, Cash Out switch (axe only) ----
  if (process.env.A11Y_LIVE) {
    const { DIR } = await import("../devnet/lib.ts");
    const A = await context(`${DIR}/web-A.json`), page = await A.newPage(), errors = watchConsole(page, "A");
    const r: any = {};
    try {
      await page.goto(`${APP}/t/${process.env.HOUSE_TABLE ?? "30"}`);
      await page.getByTestId("live-table").waitFor({ timeout: 60_000 });
      await page.getByTestId("hud-withdraw").click();
      await page.getByTestId("withdraw-dialog").waitFor();
      await page.waitForFunction(() => /\d/.test(document.querySelector("[data-testid=dialog-available]")?.textContent ?? ""), null, { timeout: 30_000 });
      r.withdraw_dialog = await axe(page, "[data-testid=withdraw-dialog]");
      await page.getByTestId("dialog-amount").fill("1");
      await page.getByTestId("dialog-withdraw").click();
      await page.getByTestId("receipt").waitFor({ timeout: 150_000 });
      r.receipt = await axe(page, "[data-testid=receipt]");
      await page.keyboard.press("Escape");
      await page.getByTestId("withdraw-dialog").waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
      const join = page.getByTestId("join-table");
      if (await join.isVisible().catch(() => false)) await join.click();
      await page.addScriptTag({ content: AXE }).catch(() => {}); // the receipt page load may have dropped it
      r.switch_reached = await reachSwitch(page, 10);
      if (r.switch_reached) r.cashout = await axe(page, "[data-testid=cashout]");
    } catch (e) {
      r.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
      r.console_errors = errors.slice(0, 10);
    }
    r.pass = !r.failed && r.withdraw_dialog?.violations.length === 0 && r.receipt?.violations.length === 0 && r.switch_reached && r.cashout?.violations.length === 0;
    ev.live = r;
    await A.close();
  } else ev.live = "not run (set A11Y_LIVE=1 with the stack up and the Cash Out program on devnet)";
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
}
await closeBrowser();
ev.pass = !ev.failed && ev.practice?.desktop?.pass && ev.practice?.phone?.pass && (typeof ev.live === "string" || ev.live.pass);
console.log(JSON.stringify(ev, null, 1));
if (process.env.SAVE_EVIDENCE) appendEvidence("ptm_d_a11y_seated", ev);
process.exit(ev.pass ? 0 : 1);
