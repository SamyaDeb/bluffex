// Phase 10, mobile layout on the practice table (no chain, no wallet): at 360×640, 390×844
// and 412×915, portrait and landscape, and at desktop size. Checks: no horizontal scroll,
// every visible tap target at least 48 px on a phone, the table's regions inside the screen
// and not overlapping, and the stage shown on desktop. Practice tables only, so screenshots
// (if LAYOUT_SHOTS names a folder outside the repository) can never show a real card.
// Usage: APP_URL=http://localhost:3000 node --import tsx layout.ts
import type { Page } from "playwright";
import { APP, appendEvidence, closeBrowser, launch, sleep, watchConsole } from "./lib.ts";

/** tsx names inner functions with a helper the page does not have; give it one. */
export const NAME_SHIM = "window.__name = (f) => f;";

export const PHONES = [
  { name: "360x640", width: 360, height: 640 },
  { name: "390x844", width: 390, height: 844 },
  { name: "412x915", width: 412, height: 915 },
];

/** Everything a phone screen must satisfy. Returns problems, empty when it passes. */
export async function checkPhoneLayout(page: Page, opts: { dock: boolean }): Promise<{ problems: string[]; targets: number; smallest: number | null }> {
  return page.evaluate(({ dock }) => {
    const problems: string[] = [];
    const vw = window.innerWidth, vh = window.innerHeight;
    if (document.documentElement.scrollWidth > vw + 0.5) problems.push(`horizontal scroll: ${document.documentElement.scrollWidth} > ${vw}`);
    if (!document.querySelector("[data-layout=compact]")) problems.push("phone layout not used");
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.01;
    };
    // tap targets: every visible control on the screen (open dialogs included)
    const targets = Array.from(document.querySelectorAll("button, a[href], input, select, [role=button], [role=slider], label.toggle")).filter(visible);
    let smallest: number | null = null;
    for (const t of targets) {
      const r = t.getBoundingClientRect();
      const m = Math.min(r.width, r.height);
      smallest = smallest === null ? m : Math.min(smallest, m);
      if (r.height < 47.5 || r.width < 47.5) problems.push(`tap target ${Math.round(r.width)}x${Math.round(r.height)}: ${(t.getAttribute("aria-label") || t.textContent || t.tagName).trim().slice(0, 30)}`);
    }
    // regions: inside the screen, and no two overlap
    const regions: { name: string; r: DOMRect }[] = [];
    const add = (sel: string, name: string) => document.querySelectorAll(sel).forEach((e, i) => visible(e) && regions.push({ name: `${name}${i}`, r: e.getBoundingClientRect() }));
    add(".hud-l .hud-plate", "hud-l");
    add(".hud-r .hud-plate", "hud-r");
    add(".mpod", "pod");
    add(".mt-chart", "chart");
    add(".mt-mid", "mid");
    add(".mt-banners", "banners");
    if (dock) {
      // the dock's contents: in landscape its top padding is the room left for the HUD
      add(".mt-me", "dock");
      add(".mt-actions .cbtn", "button");
      if (!document.querySelector(".mt-dock")) problems.push("no dock for a seated player");
    } else if (document.querySelector(".mt-dock")) problems.push("a dock is shown with no seat");
    const main = document.querySelector(".mt-main");
    const scrollTop = main?.scrollTop ?? 0;
    for (const { name, r } of regions) {
      if (name.startsWith("pod") || name === "chart0" || name === "mid0" || name.startsWith("banners")) {
        // these may scroll inside the main area on short screens; they must not go sideways
        if (r.left < -0.5 || r.right > vw + 0.5) problems.push(`${name} outside the screen sideways`);
      } else if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) problems.push(`${name} outside the screen (${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)})`);
    }
    for (let i = 0; i < regions.length; i++)
      for (let j = i + 1; j < regions.length; j++) {
        const a = regions[i], b = regions[j];
        if (a.name.startsWith("button") && b.name.startsWith("dock")) continue;
        if (b.name.startsWith("button") && a.name.startsWith("dock")) continue;
        const ix = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), iy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (ix > 0.5 && iy > 0.5) problems.push(`overlap ${a.name} / ${b.name} (${Math.round(ix)}x${Math.round(iy)})`);
      }
    // the scrolling main area must not run under the dock or the HUD: its own box ends where the dock starts
    const d = document.querySelector(".mt-dock")?.getBoundingClientRect();
    if (d && main) {
      const m = main.getBoundingClientRect();
      const landscape = vw > vh;
      if (!landscape && m.bottom > d.top + 0.5) problems.push("main area runs under the dock");
      if (landscape && m.right > d.left + 0.5) problems.push("main area runs under the dock (landscape)");
    }
    void scrollTop;
    return { problems, targets: targets.length, smallest };
  }, opts);
}

/** Waits for a practice hand where it is the player's turn (all three buttons live). */
export async function waitForTurn(page: Page, ms = 60_000) {
  await page.waitForFunction(() => {
    const b = Array.from(document.querySelectorAll(".mt-actions .cbtn, .hero-stack .cbtn")) as HTMLButtonElement[];
    return b.length === 3 && !b[0].disabled && !b[1].disabled && document.querySelector(".mt-dock.is-turn, .hero.is-turn");
  }, null, { timeout: ms });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const shots = process.env.LAYOUT_SHOTS ?? null;
  if (shots && shots.startsWith(new URL("../../", import.meta.url).pathname)) throw new Error("LAYOUT_SHOTS must be outside the repository");
  const ev: any = { what: "practice table layout (no chain)", sizes: {} };
  const b = await launch();
  try {
    for (const phone of PHONES)
      for (const orient of ["portrait", "landscape"] as const) {
        const vp = orient === "portrait" ? { width: phone.width, height: phone.height } : { width: phone.height, height: phone.width };
        const ctx = await b.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
        await ctx.addInitScript(NAME_SHIM);
        const page = await ctx.newPage(), errors = watchConsole(page, phone.name);
        await page.goto(`${APP}/play?seats=4`);
        await waitForTurn(page);
        await sleep(600);
        const atTurn = await checkPhoneLayout(page, { dock: true });
        if (shots) await page.screenshot({ path: `${shots}/practice-${phone.name}-${orient}.png` });
        // the fairness panel open, then closed again
        await page.getByRole("button", { name: "Fairness" }).click();
        const fair = await checkPhoneLayout(page, { dock: true });
        if (shots) await page.screenshot({ path: `${shots}/practice-${phone.name}-${orient}-fair.png` });
        await page.getByRole("button", { name: "Fairness" }).click();
        ev.sizes[`${phone.name} ${orient}`] = { at_turn: atTurn, fairness_open: fair, console_errors: errors.length, pass: atTurn.problems.length === 0 && fair.problems.length === 0 };
        await ctx.close();
      }
    // every hand stage (13 frames, void and split included) and every client state from doc 06
    const BANNERS = ["sending", "reconnecting", "unreachable", "expired", "renewing", "satout", "short", "busy", "error", "join", "joining"];
    ev.frames = {};
    for (const phone of PHONES)
      for (const orient of ["portrait", "landscape"] as const) {
        const vp = orient === "portrait" ? { width: phone.width, height: phone.height } : { width: phone.height, height: phone.width };
        const ctx = await b.newContext({ viewport: vp, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
        await ctx.addInitScript(NAME_SHIM);
        const page = await ctx.newPage();
        const bad: string[] = [];
        const pages = [...Array.from({ length: 13 }, (_, i) => ({ stage: i + 1, banner: "none" })), ...BANNERS.map((banner) => ({ stage: 7, banner }))];
        for (const f of pages) {
          await page.goto(`${APP}/design/frames?stage=${f.stage}&banner=${f.banner}`);
          await page.locator("[data-layout=compact]").waitFor({ timeout: 30_000 });
          await sleep(250);
          const seated = !["join", "joining"].includes(f.banner);
          const r = await checkPhoneLayout(page, { dock: seated });
          if (r.problems.length) bad.push(`frame ${f.stage} ${f.banner}: ${r.problems.slice(0, 3).join("; ")}`);
          if (shots && orient === "portrait" && phone.width === 360) await page.screenshot({ path: `${shots}/frame-${f.stage}-${f.banner}.png` });
        }
        ev.frames[`${phone.name} ${orient}`] = { checked: pages.length, problems: bad, pass: bad.length === 0 };
        await ctx.close();
      }
    // the other pages on a phone: no sideways scroll
    ev.pages = {};
    {
      const ctx = await b.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
      const page = await ctx.newPage();
      for (const path of ["/", "/lobby", "/wallet", "/rules", "/live", "/create", "/missions", "/profile", "/leaderboard", "/locker"]) {
        await page.goto(`${APP}${path}`);
        await sleep(1200);
        const w = await page.evaluate(() => document.documentElement.scrollWidth);
        ev.pages[path] = w <= 360 ? "no sideways scroll" : `sideways scroll: ${w}px`;
      }
      await ctx.close();
    }
    // desktop keeps the stage
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(NAME_SHIM);
    const page = await ctx.newPage();
    await page.goto(`${APP}/play?seats=4`);
    await waitForTurn(page);
    ev.desktop = { stage: (await page.locator(".stage").count()) === 1, phone_layout: (await page.locator("[data-layout=compact]").count()) > 0 };
    if (shots) await page.screenshot({ path: `${shots}/practice-desktop.png` });
    await ctx.close();
  } catch (e) {
    ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
  }
  ev.pass = !ev.failed && Object.values(ev.sizes).every((s: any) => s.pass) && Object.values(ev.frames ?? {}).every((s: any) => s.pass) && Object.values(ev.pages ?? {}).every((s) => s === "no sideways scroll") && ev.desktop?.stage && !ev.desktop?.phone_layout;
  await closeBrowser();
  console.log(JSON.stringify(ev, null, 1));
  if (process.env.SAVE_EVIDENCE) appendEvidence("phase10_layout", ev);
}
