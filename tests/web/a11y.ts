// Phase 10, Part D (accessibility), on local pages and the practice table only (no wallet, no
// live seat, so no private data on screen):
//   1. WCAG AA contrast (axe-core, rule color-contrast) on the table, hub, wallet and others,
//      at desktop and phone size.
//   2. Visible focus: Tab through each page; every focused control shows an outline or ring.
//   3. A full practice hand by keyboard only (F / C / R), with the turn and the result read
//      out through a polite aria-live region.
//   4. Reduced motion: no transform animation runs during that hand (fades only).
//   5. Sound is off until the player turns it on.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import type { Page } from "playwright";
import { APP, appendEvidence, closeBrowser, launch, sleep } from "./lib.ts";
import { NAME_SHIM } from "./layout.ts";

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const ev: any = {};
const PAGES = ["/", "/play?seats=4", "/tutorial", "/wallet", "/rules", "/lobby", "/live", "/missions", "/profile", "/leaderboard"];
const SIZES = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
];

async function contrast(page: Page) {
  await page.addScriptTag({ content: AXE });
  const r = await page.evaluate(async () => {
    const r = await (window as any).axe.run(document, { runOnly: { type: "rule", values: ["color-contrast"] }, resultTypes: ["violations", "incomplete"] });
    const pick = (list: any[]) =>
      list.flatMap((v: any) =>
        v.nodes.map((n: any) => {
          const d = n.any?.[0]?.data ?? {};
          return { target: String(n.target?.[0] ?? ""), text: (document.querySelector(n.target?.[0])?.textContent ?? "").trim().slice(0, 40), ratio: d.contrastRatio, need: d.expectedContrastRatio, fg: d.fgColor, bg: d.bgColor, why: d.messageKey };
        }),
      );
    return { violations: pick(r.violations), incomplete: pick(r.incomplete) };
  });
  return { violations: r.violations, ...(await pixelContrast(page, [...new Set(r.incomplete.map((x: any) => x.target))])) };
}

/**
 * Where axe cannot decide (text over a gradient, image or glow), measure the real pixels: hide
 * every glyph, screenshot the page (local practice pages only), and compare each element's text
 * colour with the background pixels in its box. The verdict uses the median background pixel;
 * `worst` is the 10th-percentile pixel, nearest the text in brightness.
 */
async function pixelContrast(page: Page, targets: string[]) {
  const vh = page.viewportSize()!.height;
  const decided: any[] = [];
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < total && y < vh * 6; y += vh) {
    await page.evaluate((y) => window.scrollTo(0, y), y);
    await sleep(250);
    const nodes = await page.evaluate((targets) => {
      const out: any[] = [];
      for (const t of targets) {
        const e = document.querySelector(t) as HTMLElement | null;
        if (!e) continue;
        const b = e.getBoundingClientRect();
        if (b.width < 2 || b.height < 2 || b.top < 0 || b.bottom > innerHeight || b.left < 0 || b.right > innerWidth) continue;
        const cs = getComputedStyle(e);
        const m = cs.color.match(/[\d.]+/g)!.map(Number);
        const px = parseFloat(cs.fontSize), w = Number(cs.fontWeight);
        const large = px >= 24 || (px >= 18.66 && w >= 700);
        out.push({ t, x: b.left, y: b.top, w: b.width, h: b.height, fg: [m[0], m[1], m[2], m[3] ?? 1], need: large ? 3 : 4.5, text: (e.textContent ?? "").trim().slice(0, 30), fill: cs.webkitTextFillColor });
      }
      return out;
    }, targets.filter((t) => !decided.some((d) => d.target === t)));
    if (!nodes.length) continue;
    await page.addStyleTag({ content: "*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;caret-color:transparent!important} svg text{fill:transparent!important}" }).then((h) => h.evaluate((el) => (el as Element).setAttribute("data-hide", "1")));
    await sleep(120);
    const png = (await page.screenshot({ type: "png" })).toString("base64");
    await page.evaluate(() => document.querySelectorAll("style[data-hide]").forEach((e) => e.remove()));
    const res = await page.evaluate(async ({ png, nodes }) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const scale = img.width / innerWidth;
      const c = new OffscreenCanvas(img.width, img.height), g = c.getContext("2d")!;
      g.drawImage(img, 0, 0);
      const lin = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const L = (r: number, gg: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
      const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      return nodes.map((n: any) => {
        const d = g.getImageData(Math.round(n.x * scale), Math.round(n.y * scale), Math.max(1, Math.round(n.w * scale)), Math.max(1, Math.round(n.h * scale))).data;
        const bgs: number[][] = [];
        for (let i = 0; i < d.length; i += 4 * 3) bgs.push([d[i], d[i + 1], d[i + 2]]);
        const blend = (bg: number[]) => [0, 1, 2].map((k) => n.fg[k] * n.fg[3] + bg[k] * (1 - n.fg[3]));
        const rs = bgs.map((bg) => { const f = blend(bg); return ratio(L(f[0], f[1], f[2]), L(bg[0], bg[1], bg[2])); }).sort((a, b) => a - b);
        return { target: n.t, text: n.text, need: n.need, median: +rs[Math.floor(rs.length / 2)].toFixed(2), worst: +rs[Math.floor(rs.length / 10)].toFixed(2), transparent: n.fg[3] === 0 };
      });
    }, { png, nodes });
    decided.push(...res);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const failing = decided.filter((d) => !d.transparent && d.median < d.need);
  return { incomplete: targets.length, pixel_checked: decided.length, pixel_fail: failing, gradient_text: decided.filter((d) => d.transparent).map((d) => d.text) };
}

/** Tabs through the page; returns focused controls with no visible indicator. */
async function focusRing(page: Page, max = 45) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const bad: string[] = [];
  let seen = 0;
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const r = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return null;
      const s = getComputedStyle(e);
      const ring = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2) || (s.boxShadow !== "none" && s.boxShadow !== "");
      const label = `${e.tagName.toLowerCase()}${e.className && typeof e.className === "string" ? "." + e.className.split(" ")[0] : ""} "${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 24)}"`;
      return { ring, label };
    });
    if (!r || r.label.startsWith("nextjs-portal")) continue; // the dev-only Next indicator
    seen++;
    if (!r.ring) bad.push(r.label);
  }
  return { tabbed: seen, no_ring: [...new Set(bad)] };
}

const b = await launch();
try {
  ev.contrast = {};
  ev.focus = {};
  for (const sz of SIZES) {
    const ctx = await b.newContext({ viewport: { width: sz.width, height: sz.height }, reducedMotion: "reduce" });
    await ctx.addInitScript(NAME_SHIM);
    await ctx.addInitScript(() => localStorage.setItem("bluffex.tutorial", "offered"));
    // no chain from here: the checks are about colours and controls
    await ctx.route(/^(?!http:\/\/(localhost|127\.0\.0\.1))/, (r) => r.abort());
    const page = await ctx.newPage();
    for (const path of PAGES) {
      await page.goto(`${APP}${path}`);
      await sleep(path.startsWith("/play") || path === "/tutorial" ? 4500 : 1800);
      ev.contrast[`${sz.name} ${path}`] = await contrast(page);
      if (sz.name === "desktop") ev.focus[path] = await focusRing(page);
    }
    await ctx.close();
  }

  // a full hand by keyboard, reduced motion, sound off
  {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await ctx.addInitScript(NAME_SHIM);
    const page = await ctx.newPage();
    await page.goto(`${APP}/play?seats=2`);
    const said: string[] = []; // every change of the live region, in order
    const moving = new Set<string>();
    const keys: string[] = [];
    let raised = false;
    const results = () => said.filter((m) => /^Hand \d+ over/.test(m)).length;
    let foldAt = -1; // said.length when F was pressed: the run ends at the result after it
    for (const end = Date.now() + 180_000; Date.now() < end && !(foldAt >= 0 && said.slice(foldAt).some((m) => /^Hand \d+ over/.test(m))); ) {
      const s = await page.evaluate(() => {
        const live = Array.from(document.querySelectorAll("[aria-live=polite]")).map((e) => e.textContent?.trim() ?? "").filter(Boolean);
        const anim = document.getAnimations().filter((a) => {
          if (a.playState !== "running") return false;
          const k = (a.effect as KeyframeEffect | null)?.getKeyframes?.() ?? [];
          return k.some((f) => ["transform", "translate", "rotate", "scale"].some((p) => p in f && f[p] !== "none"));
        }).map((a) => { const t = (a.effect as KeyframeEffect).target as Element | null; return t ? `${t.tagName.toLowerCase()}.${(t.getAttribute("class") ?? "").slice(0, 40)}` : "?"; });
        const can = Array.from(document.querySelectorAll(".cbtn")).filter((b) => !(b as HTMLButtonElement).disabled).map((b) => b.textContent?.trim() ?? "");
        const turn = !!document.querySelector(".is-turn") && can.length > 0;
        return { live, anim, turn, can };
      });
      for (const m of s.live) if (said[said.length - 1] !== m && !said.slice(-3).includes(m)) said.push(m);
      s.anim.forEach((m) => moving.add(m));
      if (s.turn) {
        // hand 1: raise once, then call or check to the end; hand 2: fold
        const k: string = results() >= 1 ? "f" : keys.length > 0 && !raised && s.can.some((t) => /^(Raise|Bet)/.test(t)) ? "r" : "c";
        raised ||= k === "r";
        if (k === "f" && foldAt < 0) foldAt = said.length;
        keys.push(`${results() + 1}:${k}`);
        await page.keyboard.press(k);
        await sleep(900);
      } else await sleep(200);
    }
    await page.getByRole("button", { name: "Settings" }).first().click();
    const soundOn = await page.getByLabel("Sound on").isChecked();
    ev.keyboard_hand = {
      keys_pressed: keys,
      announced: said.filter((m) => /Your turn|over|captured/.test(m)).slice(0, 16),
      turn_announced: said.includes("Your turn"),
      result_announced: results() >= 2 && foldAt >= 0,
      keys_used: [...new Set(keys.map((k) => k.slice(2)))].sort().join(""),
      transform_animations_seen: [...moving],
      sound_on_by_default: soundOn,
    };
    await ctx.close();
  }
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
}
await closeBrowser();
const fails = Object.entries(ev.contrast ?? {}).flatMap(([k, v]: any) => v.violations.map((x: any) => ({ page: k, ...x })));
ev.contrast_failures = fails.length;
ev.focus_without_ring = Object.fromEntries(Object.entries(ev.focus ?? {}).filter(([, v]: any) => v.no_ring.length).map(([k, v]: any) => [k, v.no_ring]));
if (process.env.A11Y_VERBOSE) console.log(JSON.stringify(fails, null, 1));
const pix = Object.entries(ev.contrast ?? {}).flatMap(([k, v]: any) => v.pixel_fail.map((x: any) => ({ page: k, ...x })));
ev.pass = !ev.failed && fails.length === 0 && pix.length === 0 && Object.keys(ev.focus_without_ring).length === 0 && ev.keyboard_hand?.turn_announced && ev.keyboard_hand?.result_announced && ev.keyboard_hand?.keys_used === "cfr" && ev.keyboard_hand?.transform_animations_seen.length === 0 && ev.keyboard_hand?.sound_on_by_default === false;
ev.pixel_contrast_failures = pix.length;
ev.axe_undecided = Object.values(ev.contrast ?? {}).reduce((n: number, v: any) => n + v.incomplete, 0);
ev.pixel_checked = Object.values(ev.contrast ?? {}).reduce((n: number, v: any) => n + v.pixel_checked, 0);
if (process.env.A11Y_VERBOSE) console.log("PIX" + JSON.stringify(pix));
console.log(JSON.stringify({ ...ev, contrast: Object.fromEntries(Object.entries(ev.contrast ?? {}).map(([k, v]: any) => [k, [v.violations.length, v.incomplete, v.pixel_checked, v.pixel_fail.length]])) }, null, 1));
if (process.env.SAVE_EVIDENCE) appendEvidence("phase10_a11y", { ...ev, contrast_list: fails, pixel_contrast_list: pix, contrast: undefined, focus: undefined });
