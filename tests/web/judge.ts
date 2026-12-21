// The new-player flow: a clean browser, Play now on the hub, to the first deal of the
// player's own cards, timed. Each run is a new burner and costs the sponsor SOL.
// Usage: tsx judge.ts [runs]
import { APP, appendResult, closeBrowser, context, dealt, sol, steps, watchConsole } from "./lib.ts";

const RUNS = Number(process.argv[2] ?? 1), results: any[] = [];
for (let i = 0; i < RUNS; i++) {
  const ctx = await context(), page = await ctx.newPage(), errors = watchConsole(page, `run${i + 1}`), before = await sol();
  const run: any = { run: i + 1 };
  try {
    await page.goto(`${APP}/`);
    await page.getByTestId("play-now").waitFor();
    const t0 = Date.now();
    await page.getByTestId("play-now").click();
    await page.waitForURL(/\/t\/\d+/, { timeout: 90_000 }).catch(() => {});
    run.setup_steps_ms = await steps(page).catch(() => null);
    if (!/\/t\//.test(page.url())) {
      run.setup_steps_ms = await steps(page);
      throw new Error(`stayed on ${new URL(page.url()).pathname}: ${await page.locator(".live-error").textContent().catch(() => "")}`);
    }
    const seatedMs = Date.now() - t0;
    await dealt(page, 120_000);
    run.click_to_first_deal_ms = Date.now() - t0;
    run.click_to_seated_ms = seatedMs;
    run.table = new URL(page.url()).pathname.split("/")[2];
    const marker = page.getByTestId("first-deal-ms");
    run.page_measured_ms = Number(await marker.getAttribute("data-ms").catch(() => null)) || null;
    run.setup_steps_ms = JSON.parse((await marker.getAttribute("data-steps").catch(() => null)) || "{}");
    run.pass = run.click_to_first_deal_ms < 30_000;
  } catch (e) {
    run.failed = String((e as Error).message).split("\n")[0].slice(0, 240);
    run.console_errors = errors.slice(0, 8);
  }
  await new Promise((r) => setTimeout(r, 1500));
  const after = await sol();
  run.lamports = { sponsor: before.sponsor - after.sponsor, faucet: before.faucet - after.faucet };
  // Leave the seat after the hand, so the house table frees up for the next run.
  if (run.click_to_first_deal_ms) {
    await page.locator("button", { hasText: "Leave seat" }).waitFor();
    for (let k = 0; k < 120; k++) {
      const b = page.locator("button", { hasText: "Leave seat" });
      if (await b.isEnabled().catch(() => false)) { await b.click(); break; }
      await new Promise((r) => setTimeout(r, 1000));
    }
    await page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-seat") === "", null, { timeout: 120_000 }).then(() => (run.left = true), () => (run.left = false));
  }
  console.log(JSON.stringify(run));
  if (run.failed) console.log(errors.join("\n"));
  results.push(run);
  appendResult("judge_flow", run);
  await ctx.close();
}
await closeBrowser();
process.exit(results.every((r) => r.pass) ? 0 : 1);
