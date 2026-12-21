// A3, the G25 path on devnet: a stranger blocks a new burner's ledger permission address by
// sending it lamports before it exists. Play now must switch to a new burner, say so, and
// still reach the first deal. The stranger is a throwaway test wallet funded by the sponsor.
// Usage: tsx g25.ts
import { PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { APP, appendEvidence, closeBrowser, context, dealt, sol, steps, walletOf, watchConsole } from "./lib.ts";
import * as P from "../devnet/lib.ts";

const ev: any = { run: "g25_blocked_ledger" }, before = await sol();
const sponsor = P.load("sponsor"), stranger = P.loadOrCreate("throwaway-g25");
const ctx = await context(), page = await ctx.newPage(), errors = watchConsole(page, "g25");
try {
  // The landing page makes the burner and logs in; nothing is paid for yet.
  await page.goto(APP);
  const first = new PublicKey(await walletOf(page));
  const ledger = P.ledgerKey(first), permission = P.permissionKey(ledger);
  ev.ledger_existed_before = !!(await P.base.account(ledger));
  const rent = await P.base.connection.getMinimumBalanceForRentExemption(0);
  // The throwaway keeps its own rent-exempt minimum; it sends only what blocks the address.
  if ((await P.base.balance(stranger.publicKey)) < 2 * rent + 10_000) ev.stranger_funded = await P.base.send([SystemProgram.transfer({ fromPubkey: sponsor.publicKey, toPubkey: stranger.publicKey, lamports: 2 * rent + 10_000 - (await P.base.balance(stranger.publicKey)) })], [P.keypairSigner(sponsor)]);
  ev.block = await P.base.send([SystemProgram.transfer({ fromPubkey: stranger.publicKey, toPubkey: permission, lamports: rent })], [P.keypairSigner(stranger)]);
  ev.blocked_address_lamports = await P.base.balance(permission);

  await page.goto(APP);
  await page.getByTestId("play-now").waitFor();
  const t0 = Date.now();
  await page.getByTestId("play-now").click();
  ev.note_shown = await page.getByTestId("burner-replaced").waitFor({ timeout: 90_000 }).then(async () => (await page.getByTestId("burner-replaced").textContent())?.trim() ?? "", () => null);
  await page.waitForURL(/\/t\/\d+/, { timeout: 120_000 });
  await dealt(page, 120_000);
  ev.click_to_first_deal_ms = Date.now() - t0;
  const second = new PublicKey(await page.evaluate(() => (window as any).__bluffexTest?.wallet?.() ?? ""));
  ev.new_burner = !second.equals(first);
  // The sponsor paid no ledger for the blocked burner: the client saw the block first.
  ev.blocked_burner_got_a_ledger = !!(await P.base.account(ledger));
  ev.new_burner_ledger_on_base = !!(await P.base.account(P.ledgerKey(second)));
  // Leave after the hand so the house table is free again.
  for (let k = 0; k < 150; k++) {
    const b = page.locator("button", { hasText: "Leave seat" });
    if (await b.isEnabled().catch(() => false)) { await b.click(); break; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  ev.left = await page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-seat") === "", null, { timeout: 120_000 }).then(() => true, () => false);
  ev.pass = !!ev.note_shown && ev.new_burner && ev.click_to_first_deal_ms > 0;
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 240);
  ev.setup_steps = await steps(page).catch(() => null);
  ev.console_errors = errors.slice(0, 8);
}
const after = await sol();
ev.lamports = { sponsor: before.sponsor - after.sponsor, faucet: before.faucet - after.faucet, throwaway_left: await P.base.balance(stranger.publicKey) };
console.log(JSON.stringify(ev, null, 1));
appendEvidence("g25_blocked_ledger", ev);
await ctx.close(); await closeBrowser();
process.exit(ev.pass ? 0 : 1);
