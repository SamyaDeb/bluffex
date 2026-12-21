// Phase 10, the tutorial hand (doc 12 §5): start to finish at 360×640 by touch, then by
// keyboard only at desktop size with reduced motion, then skipped at step 3. Every request
// that is not to the local app is blocked and counted: the tutorial must run offline (no
// chain, wallet or faucet). Also: the hub offers it once, and Rules links to it.
import type { BrowserContext, Page } from "playwright";
import { APP, appendEvidence, closeBrowser, launch, sleep, watchConsole } from "./lib.ts";
import { checkPhoneLayout, NAME_SHIM } from "./layout.ts";

const ev: any = {};
const local = (u: string) => u.startsWith(APP) || u.startsWith("data:") || u.startsWith("blob:");

async function offline(ctx: BrowserContext) {
  const outside: string[] = [];
  await ctx.route("**/*", (r) => (local(r.request().url()) ? r.continue() : (outside.push(new URL(r.request().url()).host), r.abort())));
  await ctx.routeWebSocket(/.*/, (ws) => (local(ws.url().replace(/^ws/, "http")) ? ws.connectToServer() : (outside.push(new URL(ws.url()).host), ws.close())));
  return outside;
}
const stepOf = (p: Page) => p.getByTestId("tutorial").getAttribute("data-step");

/** Plays the tutorial through; `press` performs the step's action (tap, click or key). */
async function playThrough(page: Page, press: (what: "next" | "fold" | "call" | "raise" | "cashout") => Promise<void>, onStep?: (n: string) => Promise<void>) {
  const seen: string[] = [];
  for (const end = Date.now() + 150_000; Date.now() < end; ) {
    const n = (await stepOf(page)) ?? "";
    if (seen[seen.length - 1] !== n) {
      seen.push(n);
      await onStep?.(n);
    }
    if (n === "final") break;
    const next = page.getByTestId("tutorial-next");
    if (await next.isVisible()) {
      await press("next");
      await sleep(300);
      continue;
    }
    const tut = await page.getByTestId("tutorial").getAttribute("data-tut");
    if (tut === "cashout") {
      // step 6: turn on Cash Out (the switch; no action is sent until Check)
      if (await page.getByTestId("cashout-toggle").isVisible().catch(() => false)) await press("cashout");
      await sleep(400);
      continue;
    }
    const turn = await page.locator(".is-turn").count();
    if (turn && tut && ["raise", "bet", "call", "check"].includes(tut)) {
      const b = page.locator(tut === "raise" || tut === "bet" ? ".cbtn-raise" : ".cbtn-call");
      if (await b.isEnabled()) {
        await press(tut === "raise" || tut === "bet" ? "raise" : "call");
        await sleep(700);
        continue;
      }
    }
    await sleep(250);
  }
  return seen;
}

/** Only the step's action is on: the other buttons are off while it is your turn. */
async function onlyOneOn(page: Page) {
  return page.evaluate(() => Array.from(document.querySelectorAll(".mt-actions .cbtn, .hero-stack .cbtn")).filter((b) => !(b as HTMLButtonElement).disabled).length);
}

const b = await launch();
try {
  // 1. phone, by touch, start to finish; layout checked at every step
  {
    const ctx = await b.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
    await ctx.addInitScript(NAME_SHIM);
    const outside = await offline(ctx);
    const page = await ctx.newPage(), errors = watchConsole(page, "phone");
    // the hub offers it once
    await page.goto(`${APP}/`);
    ev.offered_first_visit = await page.getByTestId("tutorial-offer").waitFor({ timeout: 20_000 }).then(() => true, () => false);
    await page.getByTestId("tutorial-start").tap();
    await page.getByTestId("tutorial").waitFor({ timeout: 20_000 });
    const layout: string[] = [];
    const onlyOne: number[] = [];
    const seen = await playThrough(
      page,
      async (w) => (w === "next" ? page.getByTestId("tutorial-next").tap() : w === "cashout" ? page.getByTestId("cashout-toggle").tap() : page.locator(w === "raise" ? ".cbtn-raise" : ".cbtn-call").tap()),
      async (n) => {
        await sleep(400);
        const r = await checkPhoneLayout(page, { dock: true });
        layout.push(...r.problems.map((p) => `step ${n}: ${p}`));
        // on your turn exactly one action is on; at the Cash Out switch none is, until it is on
        const tut = await page.getByTestId("tutorial").getAttribute("data-tut");
        if (tut !== "cashout" && (await page.locator(".is-turn").count())) onlyOne.push(await onlyOneOn(page));
      },
    );
    ev.phone_touch = { steps_seen: seen, layout_problems: layout, enabled_buttons_on_your_turn: [...new Set(onlyOne)], final_shown: seen.includes("final"), play_link: await page.getByTestId("tutorial-play").getAttribute("href"), console_errors: errors.length };
    await page.goto(`${APP}/`);
    await sleep(1500);
    ev.offered_again_after = (await page.getByTestId("tutorial-offer").count()) > 0;
    await page.goto(`${APP}/rules`);
    ev.rules_link = await page.getByTestId("rules-tutorial").getAttribute("href");
    ev.phone_touch.requests_outside_app = [...new Set(outside.filter((h) => !/^(localhost|127\.0\.0\.1)/.test(h)))];
    ev.phone_touch.pass = seen.join(",") === "0,1,2,3,4,5,6,7,final" && layout.length === 0 && ev.phone_touch.enabled_buttons_on_your_turn.every((n: number) => n === 1);
    await ctx.close();
  }
  // 2. keyboard only, desktop, reduced motion
  {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await ctx.addInitScript(NAME_SHIM);
    await ctx.addInitScript(() => localStorage.setItem("bluffex.tutorial", "offered"));
    const outside = await offline(ctx);
    const page = await ctx.newPage(), errors = watchConsole(page, "keys");
    await page.goto(`${APP}/tutorial`);
    await page.getByTestId("tutorial").waitFor({ timeout: 20_000 });
    const focusOnBubble: boolean[] = [];
    const seen = await playThrough(
      page,
      async (w) => {
        if (w === "next") {
          // Tab from the bubble (it holds the focus) to Next, then Enter
          for (let i = 0; i < 4; i++) {
            if (await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "tutorial-next")) break;
            await page.keyboard.press("Tab");
          }
          await page.keyboard.press("Enter");
        } else if (w === "cashout") {
          // Tab to the switch, then Space
          for (let i = 0; i < 30; i++) {
            if (await page.evaluate(() => document.activeElement?.getAttribute("data-testid") === "cashout-toggle")) break;
            await page.keyboard.press("Tab");
          }
          await page.keyboard.press("Space");
        } else await page.keyboard.press(w === "raise" ? "r" : "c");
      },
      async (n) => {
        if (n !== "0") focusOnBubble.push(await page.evaluate(() => !!document.activeElement?.closest("[data-testid=tutorial-bubble]")));
      },
    );
    // reduced motion: nothing moves with a transform animation
    const moving = await page.evaluate(() => document.getAnimations().filter((a) => {
      const k = (a.effect as KeyframeEffect | null)?.getKeyframes?.() ?? [];
      return a.playState === "running" && k.some((f) => "transform" in f || "translate" in f || "rotate" in f || "scale" in f);
    }).length);
    ev.keyboard_reduced_motion = { steps_seen: seen, focus_moves_to_each_bubble: focusOnBubble.every(Boolean), transform_animations_running_at_end: moving, console_errors: errors.length, requests_outside_app: [...new Set(outside)] };
    ev.keyboard_reduced_motion.pass = seen.join(",") === "0,1,2,3,4,5,6,7,final" && focusOnBubble.every(Boolean) && moving === 0;
    await ctx.close();
  }
  // 3. skipped at step 3
  {
    const ctx = await b.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
    await ctx.addInitScript(NAME_SHIM);
    const outside = await offline(ctx);
    const page = await ctx.newPage();
    await page.goto(`${APP}/tutorial`);
    await page.getByTestId("tutorial").waitFor({ timeout: 20_000 });
    for (const end = Date.now() + 60_000; Date.now() < end && (await stepOf(page)) !== "3"; ) {
      if (await page.getByTestId("tutorial-next").isVisible()) await page.getByTestId("tutorial-next").tap();
      await sleep(300);
    }
    const at = await stepOf(page);
    await page.getByTestId("tutorial-skip").tap();
    await page.waitForURL(`${APP}/`, { timeout: 20_000 });
    ev.skipped = { at_step: at, back_on: new URL(page.url()).pathname, mark: await page.evaluate(() => localStorage.getItem("bluffex.tutorial")), requests_outside_app: [...new Set(outside)] };
    ev.skipped.pass = at === "3" && ev.skipped.back_on === "/" && ev.skipped.mark === "skipped";
    await ctx.close();
  }
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
}
// The hub warms up the chain login when it opens (Play now is one click away); the
// tutorial page itself must ask nothing from outside the app.
ev.tutorial_page_offline = ev.keyboard_reduced_motion?.requests_outside_app?.length === 0 && ev.skipped?.requests_outside_app?.length === 0;
ev.pass = !ev.failed && ev.offered_first_visit && !ev.offered_again_after && ev.rules_link === "/tutorial" && ev.phone_touch?.pass && ev.keyboard_reduced_motion?.pass && ev.skipped?.pass && ev.tutorial_page_offline;
await closeBrowser();
console.log(JSON.stringify(ev, null, 1));
if (process.env.SAVE_EVIDENCE) appendEvidence("phase10_tutorial", ev);
