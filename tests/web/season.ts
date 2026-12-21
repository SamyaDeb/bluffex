// The season board on /leaderboard: what the page shows must be what the public Season
// account says, read here independently. Works before the season exists too.
// Usage: APP_URL=http://localhost:3000 node --import tsx season.ts   (SHOTS=<folder outside the repository>)
import { observer, rankSeason, seasonKey } from "../devnet/lib.ts";
import { APP, closeBrowser, launch } from "./lib.ts";

const per = await observer(null), problems: string[] = [];
const browser = await launch();
const read = async () => {
  const s = await per.read("Season", seasonKey);
  return s && rankSeason(s).map((r) => `${r.place ?? "–"} ${r.wallet.toBase58()} ${r.hands} ${r.net}`);
};
for (const [name, width, height] of [["desktop", 1280, 900], ["phone", 360, 740]] as const) {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(`${APP}/leaderboard`);
  await page.locator("[data-testid=season]:not([data-state=loading])").waitFor({ timeout: 20_000 });
  const state = await page.locator("[data-testid=season]").getAttribute("data-state");
  // A hand may settle between the two reads, so compare until they agree.
  let same = false, want: string[] | null = null, got: string[] = [];
  for (let i = 0; i < 6 && !same; i++) {
    want = await read();
    got = await page.locator(".season-row").evaluateAll((l) => l.map((e) => `${e.querySelector(".lrow-pos")!.textContent} ${e.getAttribute("data-wallet")} ${e.getAttribute("data-hands")} ${e.getAttribute("data-net")}`));
    same = want === null ? state === "none" : state === "live" && want.join() === got.join();
    if (!same) await page.waitForTimeout(4_000);
  }
  if (!same) problems.push(`${name}: page (${state}, ${got.length} rows) differs from the chain (${want === null ? "no season" : `${want.length} rows`})`);
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) problems.push(`${name}: scrolls sideways`);
  if (errors.length) problems.push(`${name}: ${errors[0]}`);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/season-${name}.png`, fullPage: true });
  console.log(JSON.stringify({ view: name, state, rows: got.length, same_as_chain: same }));
}
await closeBrowser();
console.log(JSON.stringify({ pass: !problems.length, problems }));
process.exit(problems.length ? 1 : 0);
