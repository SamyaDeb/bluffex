// Shared by the web runs: a browser with no traces, screenshots or videos (hole cards may be
// on screen), console lines scrubbed of login tokens, and results appended to
// test-results/web-play.json. Each run's browser context starts clean unless reused.
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import fs from "node:fs";

export const APP = process.env.APP_URL ?? "http://localhost:3000";
export const HEALTH = process.env.HEALTH_URL ?? "http://127.0.0.1:8789/health";
export const ROOT = new URL("../../", import.meta.url).pathname;
export const RESULTS = `${ROOT}test-results/web-play.json`;
fs.mkdirSync(`${ROOT}test-results`, { recursive: true });
/** The house table these runs play at. */
export const HOUSE = process.env.HOUSE_TABLE ?? "30";
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const scrub = (t: string) => t.replace(/([?&]token=)[^&\s"'<>)]+/gi, "$1[removed]").replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, "[removed]");

let browser: Browser | null = null;
export async function launch(): Promise<Browser> {
  // The cached headless shell; PLAYWRIGHT_CHROMIUM overrides it.
  const cached = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM ?? (fs.existsSync(cached) ? cached : undefined);
  // WEB_PORT: where the app really listens when port 3000 is taken. The page keeps the origin
  // http://localhost:3000, which the saved browsers and the services' ALLOWED_ORIGIN expect.
  const args = process.env.WEB_PORT ? [`--host-resolver-rules=MAP localhost:3000 127.0.0.1:${process.env.WEB_PORT}`] : [];
  return (browser ??= await chromium.launch({ headless: true, executablePath, args }));
}
export async function closeBrowser() {
  await browser?.close();
  browser = null;
}
/** A clean context: no storage, no trace, no video. `storage` reuses a saved one (IndexedDB too). */
export async function context(storage?: string): Promise<BrowserContext> {
  const b = await launch();
  return b.newContext({ viewport: { width: 1440, height: 900 }, ...(storage ? { storageState: storage } : {}) });
}
/** Console errors, scrubbed; kept in memory and printed only on failure. */
export function watchConsole(page: Page, name: string): string[] {
  const lines: string[] = [];
  page.on("console", (m) => m.type() === "error" && lines.push(`[${name}] ${scrub(m.text()).slice(0, 200)}`));
  page.on("pageerror", (e) => lines.push(`[${name}] pageerror ${scrub(String(e.message)).slice(0, 200)}`));
  return lines;
}
export const steps = (page: Page) =>
  page.$$eval("[data-step]", (els) => Object.fromEntries(els.map((e) => [e.getAttribute("data-step")!, { state: e.getAttribute("data-state"), ms: e.getAttribute("data-ms") ? Number(e.getAttribute("data-ms")) : null }])));
/** The player's own two cards are on the table. Their values are never read. */
export const dealt = (page: Page, timeout: number) => page.locator(".hero .hero-card").nth(1).waitFor({ state: "attached", timeout });
export async function sol(): Promise<{ sponsor: number; faucet: number }> {
  const { BASE_URL } = await import("../devnet/lib.ts");
  void BASE_URL;
  const P = await import("../devnet/lib.ts");
  return { sponsor: await P.base.balance(P.load("sponsor").publicKey), faucet: await P.base.balance(P.load("faucet-payer").publicKey) };
}
export function appendResult(key: string, run: unknown) {
  const all = fs.existsSync(RESULTS) ? JSON.parse(fs.readFileSync(RESULTS, "utf8")) : {
    note: "The web app on devnet and devnet-tee, run with Playwright on one development machine against the local relayer. No private values: no cards, keys, tokens or balances of other players. Failed runs are kept.",
    runs: {},
  };
  (all.runs[key] ??= []).push(run);
  fs.writeFileSync(RESULTS, JSON.stringify(all, null, 2) + "\n");
}
/** Waits until the page's wallet address is shown on /wallet, and returns it. */
export async function walletOf(page: Page): Promise<string> {
  await page.goto(`${APP}/wallet`);
  const el = page.getByTestId("wallet-address");
  await page.waitForFunction(() => (document.querySelector("[data-testid=wallet-address]")?.textContent ?? "…").length > 30, null, { timeout: 30_000 });
  return (await el.textContent())!.trim();
}

/** The wallet a saved browser holds, from the name of its sealing-key record (a public key). */
function savedWallet(file: string): string | null {
  try {
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    const keys: string[] = s.origins.flatMap((o: any) => (o.indexedDB ?? []).flatMap((d: any) => d.stores.flatMap((st: any) => st.records.map((r: any) => String(r.key)))));
    return keys.find((k) => k.startsWith("seal:"))?.slice(5) ?? null;
  } catch {
    return null;
  }
}
/**
 * Saves a browser's storage over `file`, but never loses a wallet: if the file held another
 * wallet, that file is kept first as `<file>.replaced-<first 8 of its wallet>.json` (mode 600).
 * Burner keys live only in these files and may hold test USDC.
 */
export async function saveBrowser(ctx: BrowserContext, file: string) {
  const tmp = `${file}.new`;
  await ctx.storageState({ path: tmp, indexedDB: true });
  fs.chmodSync(tmp, 0o600);
  const before = fs.existsSync(file) ? savedWallet(file) : null, after = savedWallet(tmp);
  if (before && before !== after) {
    const keep = file.replace(/\.json$/, `.replaced-${before.slice(0, 8)}.json`);
    if (!fs.existsSync(keep)) fs.copyFileSync(file, keep);
    fs.chmodSync(keep, 0o600);
  }
  fs.renameSync(tmp, file);
}
