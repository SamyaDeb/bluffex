// The phone layout on devnet, the house table, with the local relayer and its two labelled bots:
//   1. phone: a full live hand at 360×640 by touch (saved browser web-A); at each of the
//      player's turns every tap target is checked to be at least 48 px and nothing overlaps.
//   2. desktop: a full live hand at 1440×900 by mouse (saved browser web-B).
//   3. keyboard: a full live hand by keys only (F / C / R), reduced motion on (web-A): the turn
//      and the result are read out by the polite live region; no transform animation runs.
//   4. spectator at 360×640: no dock, no action buttons, no sideways scroll.
// Needs a build with NEXT_PUBLIC_TEST_HOOKS=1. No screenshots, no traces; the saved browsers
// are read, never written back. Nothing private is printed.
import type { BrowserContext, Page } from "playwright";
import { HOUSE, APP, appendResult, closeBrowser, launch, sleep, sol, watchConsole } from "./lib.ts";
import { checkPhoneLayout, NAME_SHIM } from "./layout.ts";
import * as P from "../devnet/lib.ts";

const ev: any = {}, before = await sol();
/** Which runs to make; all by default. */
const PARTS = (process.env.PARTS ?? "phone_touch,desktop,keyboard_reduced_motion,spectator_phone").split(",");
const attr = (p: Page, a: string) => p.getByTestId("live-table").getAttribute(`data-${a}`);
const b = await launch();
async function ctx(storage: string | null, opts: Parameters<typeof b.newContext>[0]): Promise<BrowserContext> {
  const c = await b.newContext({ ...opts, ...(storage ? { storageState: `${P.DIR}/${storage}.json` } : {}) });
  await c.addInitScript(NAME_SHIM);
  return c;
}

/** Play now from the landing page to a seat at the house table. */
async function sit(page: Page, tap: boolean) {
  await page.goto(`${APP}/`);
  const go = page.getByTestId("play-now");
  await go.waitFor({ timeout: 30_000 });
  await (tap ? go.tap() : go.click());
  await page.waitForURL(new RegExp(`/t/${HOUSE}$`), { timeout: 150_000 });
  await page.getByTestId("live-table").waitFor();
  await page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-seat") !== "", null, { timeout: 60_000 });
  // A seat kept from an earlier run (play.ts leaves its players seated) may have been sat out.
  await sleep(2_000);
  for (const id of ["banner-satout", "banner-short"]) {
    const btn = page.getByTestId(id).getByRole("button");
    if (await btn.isVisible().catch(() => false)) await (tap ? btn.tap() : btn.click());
  }
}
/** Leaves between hands so the next run (and the bots) find the table as it was. */
async function leave(page: Page, tap: boolean) {
  for (let k = 0; k < 150; k++) {
    if ((await attr(page, "seat")) === "") return true;
    const btn = page.getByRole("button", { name: "Leave seat" }).first();
    if (await btn.isEnabled().catch(() => false)) await (tap ? btn.tap() : btn.click()).catch(() => {});
    await sleep(1000);
  }
  return (await attr(page, "seat")) === "";
}

/**
 * Plays one whole hand from its deal to its result: raise once when the player can, otherwise
 * check or call. `act` performs the action ("r" or "c"); `atTurn` runs before each action.
 */
async function playHand(page: Page, act: (k: "r" | "c") => Promise<void>, atTurn?: () => Promise<void>) {
  const out: any = { actions: [] as string[] };
  // a hand that starts after this point, with this player dealt in
  // The hand already under way is played too: a player who only waits is sat out for missed turns.
  for (const end = Date.now() + 120_000; Date.now() < end; await sleep(250)) {
    if ((await attr(page, "stage")) === "waiting" || (await attr(page, "result"))) break;
    if ((await attr(page, "turn")) === "1") await act("c").catch(() => {});
  }
  const startHand = Number(await attr(page, "hand"));
  // That hand may have left the stack short, or the seat sat out: answer the prompt when it comes.
  let waiting = true;
  void (async () => {
    for (; waiting; await sleep(500)) for (const id of ["banner-satout", "banner-short"]) {
      const btn = page.getByTestId(id).getByRole("button");
      if (await btn.isVisible().catch(() => false)) await btn.click({ timeout: 2000 }).catch(() => {});
    }
  })();
  await page.waitForFunction((h) => {
    const t = document.querySelector("[data-testid=live-table]");
    return Number(t?.getAttribute("data-hand")) > h && !t?.getAttribute("data-result") && (window as any).__bluffexTest?.view()?.heroCards?.length === 2;
  }, startHand, { timeout: 180_000 }).finally(() => (waiting = false));
  out.hand = Number(await attr(page, "hand"));
  let raised = false;
  for (const end = Date.now() + 240_000; Date.now() < end; ) {
    const [hand, result, turn] = [Number(await attr(page, "hand")), await attr(page, "result"), await attr(page, "turn")];
    if (hand !== out.hand || result) break;
    if (turn === "1") {
      await atTurn?.();
      const canRaise = await page.locator(".cbtn-raise").isEnabled().catch(() => false);
      const k: "r" | "c" = !raised && canRaise && out.actions.length > 0 ? "r" : "c";
      raised ||= k === "r";
      // A button that is off again means the clock ran out first; waiting on it would miss the result.
      if (!(await act(k).then(() => true, () => false))) { out.missed_clicks = (out.missed_clicks ?? 0) + 1; continue; }
      out.actions.push(k);
      await page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-turn") !== "1", null, { timeout: 20_000 }).catch(() => {});
    } else await sleep(250);
  }
  await page.waitForFunction((h) => {
    const t = document.querySelector("[data-testid=live-table]");
    return Number(t?.getAttribute("data-hand")) === h && !!t?.getAttribute("data-result");
  }, out.hand, { timeout: 90_000 }).catch(() => {});
  out.result = await attr(page, "result");
  const v = await page.evaluate(() => (window as any).__bluffexTest.view());
  out.on_chain_view_hand = v.handNumber;
  out.bots_labelled = v.seats.filter((s: any) => s?.isBot).length;
  return out;
}

try {
  // ---------- 1. phone, by touch ----------
  if (PARTS.includes("phone_touch")) {
    const c = await ctx("web-A", { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
    const page = await c.newPage(), errors = watchConsole(page, "phone");
    await sit(page, true);
    const problems: string[] = [];
    let smallest = Infinity, turnsChecked = 0;
    const hand = await playHand(
      page,
      (k) => page.locator(k === "r" ? ".cbtn-raise" : ".cbtn-call").tap({ timeout: 3000 }),
      async () => {
        const r = await checkPhoneLayout(page, { dock: true });
        problems.push(...r.problems);
        if (r.smallest !== null) smallest = Math.min(smallest, r.smallest);
        turnsChecked++;
      },
    );
    const pods = await page.locator(".mpod .pod-bot").count();
    // Between hands the dock offers "Withdraw to my wallet", 48 px, nothing overlapping.
    const dw = page.getByTestId("dock-withdraw");
    const dockWithdraw: any = { shown: await dw.isVisible().catch(() => false) };
    if (dockWithdraw.shown) {
      const box = await dw.boundingBox();
      dockWithdraw.height_px = box?.height ?? 0;
      const r = await checkPhoneLayout(page, { dock: true });
      dockWithdraw.layout_problems = r.problems;
      dockWithdraw.smallest_target_px = r.smallest;
      dockWithdraw.settle_chip_in_dock = await page.getByTestId("settle-chip-dock").isVisible().catch(() => false);
      // A two-line banner (as an error or "Leaving…" would be) must still fit above the dock.
      await page.evaluate(() => {
        const d = document.createElement("div");
        d.className = "live-banner";
        d.id = "layout-stress";
        d.textContent = "Layout check: a banner two lines long, as a long error message would be, shown at the end of a hand.";
        document.querySelector(".mt-banners .live-banners")?.appendChild(d);
      });
      const stress = await checkPhoneLayout(page, { dock: true });
      await page.evaluate(() => document.getElementById("layout-stress")?.remove());
      dockWithdraw.layout_problems = [...dockWithdraw.layout_problems, ...stress.problems.map((x: string) => `with a banner: ${x}`)];
    }
    dockWithdraw.pass = dockWithdraw.shown && dockWithdraw.height_px >= 47.5 && dockWithdraw.settle_chip_in_dock && dockWithdraw.layout_problems.length === 0;
    ev.phone_touch = { ...hand, turns_checked: turnsChecked, smallest_target_px: smallest, layout_problems: [...new Set(problems)], bot_badges: pods, phone_layout: (await page.locator("[data-layout=compact]").count()) > 0, dock_withdraw: dockWithdraw, left_seat: await leave(page, true), console_errors: errors.length };
    ev.phone_touch.pass = !!hand.result && turnsChecked > 0 && smallest >= 47.5 && problems.length === 0 && pods === hand.bots_labelled && dockWithdraw.pass && ev.phone_touch.left_seat;
    await c.close();
  }
  // ---------- 2. desktop, by mouse ----------
  if (PARTS.includes("desktop")) {
    const c = await ctx("web-B", { viewport: { width: 1440, height: 900 } });
    const page = await c.newPage(), errors = watchConsole(page, "desktop");
    await sit(page, false);
    const hand = await playHand(page, (k) => page.locator(k === "r" ? ".cbtn-raise" : ".cbtn-call").click({ timeout: 3000 }));
    ev.desktop = { ...hand, stage_layout: (await page.locator("[data-layout=compact]").count()) === 0, left_seat: await leave(page, false), console_errors: errors.length };
    ev.desktop.pass = !!hand.result && ev.desktop.stage_layout && ev.desktop.left_seat;
    await c.close();
  }
  // ---------- 3. keyboard only, reduced motion ----------
  if (PARTS.includes("keyboard_reduced_motion")) {
    const c = await ctx("web-A", { viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await c.newPage(), errors = watchConsole(page, "keys");
    await sit(page, false);
    const said: string[] = [], moving = new Set<string>();
    let watching = true;
    (async () => {
      while (watching) {
        const s = await page.evaluate(() => ({
          live: Array.from(document.querySelectorAll("[aria-live=polite]")).map((e) => e.textContent?.trim() ?? "").filter(Boolean),
          anim: document.getAnimations().filter((a) => a.playState === "running" && ((a.effect as KeyframeEffect | null)?.getKeyframes?.() ?? []).some((f) => ["transform", "translate", "rotate", "scale"].some((p) => p in f && f[p] !== "none"))).map((a) => { const t = (a.effect as KeyframeEffect).target as Element | null; return t ? `${t.tagName.toLowerCase()}.${(t.getAttribute("class") ?? "").slice(0, 30)}` : "?"; }),
        })).catch(() => ({ live: [], anim: [] }));
        for (const m of s.live) if (!said.slice(-4).includes(m)) said.push(m);
        s.anim.forEach((a: string) => moving.add(a));
        await sleep(200);
      }
    })();
    // the hand: no mouse from here on
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    // C and R as they come, then F at the third turn: all three keys in one hand
    const keys: string[] = [];
    const hand = await playHand(page, async (k) => {
      const key = keys.length === 2 ? "f" : k;
      keys.push(key);
      await page.keyboard.press(key);
    });
    const folded = keys.includes("f");
    await sleep(2500);
    watching = false;
    ev.keyboard_reduced_motion = {
      ...hand,
      keys_pressed: keys,
      folded_with_f: folded,
      turn_announced: said.includes("Your turn"),
      result_announced: said.some((m) => new RegExp(`^Hand ${hand.hand} over`).test(m)),
      announced: said.filter((m) => /Your turn|over|captured/.test(m)).slice(0, 14),
      transform_animations_seen: [...moving],
      left_seat: await leave(page, false),
      console_errors: errors.length,
    };
    const k = ev.keyboard_reduced_motion;
    k.console_error_lines = errors.slice(0, 3);
    k.pass = !!hand.result && keys.includes("r") && keys.includes("c") && folded && k.turn_announced && k.result_announced && moving.size === 0 && k.left_seat;
    await c.close();
  }
  // ---------- 4. spectator at 360 ----------
  if (PARTS.includes("spectator_phone")) {
    const c = await ctx(null, { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
    const page = await c.newPage();
    await page.goto(`${APP}/t/${HOUSE}?watch=1`);
    await page.getByTestId("live-table").waitFor({ timeout: 30_000 });
    await sleep(4000);
    const r = await checkPhoneLayout(page, { dock: false });
    ev.spectator_phone = {
      spectator: (await attr(page, "spectator")) !== null,
      phone_layout: (await page.locator("[data-layout=compact]").count()) > 0,
      dock: await page.locator(".mt-dock").count(),
      action_buttons: await page.locator(".cbtn").count(),
      layout_problems: r.problems,
      smallest_target_px: r.smallest,
    };
    ev.spectator_phone.pass = ev.spectator_phone.phone_layout && ev.spectator_phone.dock === 0 && ev.spectator_phone.action_buttons === 0 && r.problems.length === 0;
    await c.close();
  }
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
}
await closeBrowser();
const after = await sol();
ev.lamports = { sponsor: before.sponsor - after.sponsor, faucet: before.faucet - after.faucet };
ev.parts = PARTS;
ev.pass = !ev.failed && PARTS.every((k) => ev[k]?.pass);
console.log(JSON.stringify(ev, null, 1));
if (process.env.SAVE_EVIDENCE) appendResult("phase10_live", ev);
process.exit(ev.pass ? 0 : 1);
