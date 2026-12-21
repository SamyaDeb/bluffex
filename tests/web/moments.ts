// Play the Market, Phase C, end to end on devnet: play live hands at the house table as web-A
// until the moments service finds a moment of web-A's, claim it from the table's toast, read
// the Metaplex Core card back from the chain (owner, update authority, name, attributes), claim
// again (same card, nothing new minted), see it in the profile's Collection, then earn a
// practice moment and check that it is labelled and cannot be claimed. Last, checks the
// service's log and the pages for secrets.
// Needs the stack (tests/web/stack.ts) with `moments` running and the web built by it.
// Usage: npx tsx moments.ts    Writes evidence/devnet/moments.json (failed runs are kept).
import fs from "node:fs";
import { fetchAsset, mplCore } from "@metaplex-foundation/mpl-core";
import { publicKey } from "@metaplex-foundation/umi";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import * as P from "../devnet/lib.ts";
import { base58 } from "@metaplex-foundation/umi/serializers";
import { HOUSE, APP, closeBrowser, launch, ROOT, saveBrowser, scrub, sleep, sol, walletOf, watchConsole } from "./lib.ts";

const MOMENTS = process.env.MOMENTS_URL ?? "http://127.0.0.1:8791";
const OUT = `${ROOT}evidence/devnet/moments.json`;
const LOG = `${P.DIR}/relayer-ptm/moments.log`;
const RPC = "https://api.devnet.solana.com";
const ev: any = { checks: {} };
const fail = (k: string, why: unknown) => ((ev.checks[k] = { pass: false, why: scrub(String(why)).slice(0, 300) }), false);
const operatorRef = fs.readFileSync(`${ROOT}.env`, "utf8").match(/^MOMENTS_OPERATOR_REF=file:(.+)$/m)?.[1];
if (!operatorRef) throw new Error("MOMENTS_OPERATOR_REF missing in .env");
const operator = P.loadFile(operatorRef); // used only to compare addresses and to scan for leaks; never printed
const opSol = async () => P.base.balance(operator.publicKey);
const health = async () => (await fetch(`${MOMENTS}/health`)).json() as Promise<any>;
const earned = async (wallet: string) =>
  ((await (await fetch(`${MOMENTS}/moments`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet }) })).json()) as any).moments as any[];

const h0 = await health();
const lamportsOp0 = await opSol(); // lamports
ev.service = { authority: h0.authority, authority_is_operator: h0.authority === operator.publicKey.toBase58(), operator_sol_before: lamportsOp0 / 1e9 };
const lamports0 = await sol();
const logStart = fs.existsSync(LOG) ? fs.statSync(LOG).size : 0;
const b = await launch();
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, storageState: `${P.DIR}/web-A.json` });
const page = await ctx.newPage();
const errors = watchConsole(page, "A");
let asset = "", wallet = "", moment = "";
try {
  // ---- 1. play until web-A has a moment ----
  wallet = await walletOf(page);
  await page.goto(APP);
  await page.getByTestId("play-now").click();
  await page.waitForURL(new RegExp(`/t/${HOUSE}$`), { timeout: 150_000 });
  await page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-seat") !== "", null, { timeout: 90_000 });
  const before = await earned(wallet);
  ev.play = { earned_before: before.map((m) => m.moment), minted_before: before.filter((m) => m.minted).map((m) => m.moment) };
  const attr = (a: string) => page.getByTestId("live-table").getAttribute(`data-${a}`);
  const t0 = Date.now();
  let hands = new Set<string>(), unseatedSince = 0;
  while (Date.now() - t0 < 25 * 60_000) {
    for (const id of ["banner-satout", "banner-short"]) {
      const btn = page.getByTestId(id).getByRole("button");
      if (await btn.isVisible().catch(() => false)) await btn.click().catch(() => {});
    }
    // unseated (lost the stack, or sat out and evicted): sit again from the private balance
    if ((await attr("seat")) === "") {
      unseatedSince ||= Date.now();
      const join = page.getByTestId("join-table");
      if (await join.isVisible().catch(() => false)) (await join.click().catch(() => {}), (ev.play.reseated = (ev.play.reseated ?? 0) + 1));
      if (Date.now() - unseatedSince > 4 * 60_000) throw new Error("web-A could not sit again within 4 minutes");
    } else unseatedSince = 0;
    if ((await attr("turn")) === "1") await page.locator(".cbtn-call").click({ timeout: 2000 }).catch(() => {});
    const r = await attr("result"), n = await attr("hand");
    if (r && n) hands.add(`${n}:${r}`);
    if (await page.getByTestId("moment-toast").isVisible().catch(() => false)) break;
    await sleep(700);
  }
  ev.play.hands_seen = [...hands];
  ev.play.minutes = Math.round((Date.now() - t0) / 6000) / 10;
  const toast = page.getByTestId("moment-toast");
  if (!(await toast.isVisible())) throw new Error("no moment toast within 25 minutes");
  moment = (await toast.getAttribute("data-moment"))!;
  ev.toast = { moment, text: (await toast.innerText()).replace(/\s+/g, " ").slice(0, 300), has_card_note: (await toast.innerText()).includes("Never sold") };

  // ---- 2. claim from the toast; shown only once read on chain ----
  const tc = Date.now();
  await page.getByTestId("moment-claim").click();
  await page.getByTestId("moment-minted").waitFor({ timeout: 120_000 });
  asset = (await page.getByTestId("moment-minted").getAttribute("data-asset"))!;
  ev.claim = { ms_to_shown: Date.now() - tc, asset };

  // ---- 3. read the card from the chain ----
  const umi = createUmi(RPC, { commitment: "confirmed" }).use(mplCore());
  const a = await fetchAsset(umi, publicKey(asset));
  const attrs = Object.fromEntries((a.attributes?.attributeList ?? []).map((x) => [x.key, x.value]));
  const list = await earned(a.owner.toString());
  const rec = list.find((m) => m.moment === moment);
  const mintSig = rec?.minted?.signature ?? null;
  const tx = mintSig ? await P.base.connection.getTransaction(mintSig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }) : null;
  ev.chain = {
    asset,
    owner: a.owner.toString(),
    name: a.name,
    update_authority: a.updateAuthority.address?.toString() ?? null,
    attributes: attrs,
    mint_signature: mintSig,
    mint_confirmed: !!tx && !tx.meta?.err,
    explorer: `https://explorer.solana.com/address/${asset}?cluster=devnet`,
  };
  ev.chain.checks = {
    owner_is_player: a.owner.toString() === wallet,
    authority_is_operator: ev.chain.update_authority === operator.publicKey.toBase58(),
    attributes_match_service: !!rec && attrs.moment === moment && attrs.table === rec.table && attrs.hand === rec.hand && attrs.points === (rec.points === null ? "not shown" : String(rec.points)),
    devnet_label: attrs.network === "devnet",
  };
  ev.checks.chain = { pass: Object.values(ev.chain.checks).every(Boolean) && ev.chain.mint_confirmed };

  // ---- 4. claim again: same card, nothing new on chain ----
  const sol1 = await opSol();
  const again = await page.evaluate(async ([url, w, m]) => (await fetch(`${url}/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: w, moment: m, signature: "x" }) })).json(), [MOMENTS, wallet, moment]);
  await sleep(3000);
  ev.again = { asset_same: again.asset === asset, already: again.already === true, operator_sol_unchanged: (await opSol()) === sol1 };
  ev.checks.idempotent = { pass: ev.again.asset_same && ev.again.already && ev.again.operator_sol_unchanged };
  // a claim for a moment this wallet has not earned is refused
  const unearned = ["won_with_flat", "river_comeback", "split_pot", "full_table", "hot_streak"].find((m) => !list.some((x) => x.moment === m));
  if (unearned) {
    const r = await fetch(`${MOMENTS}/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet, moment: unearned, signature: "A".repeat(88) }) });
    ev.checks.unearned_refused = { pass: r.status === 404, status: r.status, moment: unearned };
  }

  // ---- 5. leave the seat, then the Collection ----
  const close = page.getByTestId("moment-close");
  if (await close.isVisible().catch(() => false)) await close.click();
  for (let k = 0; k < 120 && (await attr("seat")) !== ""; k++) {
    const leave = page.getByTestId("leave-seat");
    if (await leave.isEnabled().catch(() => false)) await leave.click().catch(() => {});
    await sleep(1000);
  }
  ev.left_seat = (await attr("seat")) === "";
  await page.goto(`${APP}/profile`);
  const card = page.locator(`[data-testid=collection-card][data-asset="${asset}"]`);
  await card.waitFor({ timeout: 60_000 }).catch(() => {});
  ev.collection = { card_shown: await card.isVisible().catch(() => false), cards: await page.getByTestId("collection-card").count(), text: (await card.innerText().catch(() => "")).replace(/\s+/g, " ") };
  ev.checks.collection = { pass: ev.collection.card_shown };
} catch (e) {
  fail("live", e);
}
await saveBrowser(ctx, `${P.DIR}/web-A.json`);

// ---- 6. practice: labelled, never claimable ----
try {
  const pp = await ctx.newPage();
  await pp.goto(`${APP}/play?seats=4`);
  const t = Date.now();
  let seen = false;
  while (Date.now() - t < 5 * 60_000) {
    if (await pp.getByTestId("practice-moment").isVisible().catch(() => false)) {
      seen = true;
      break;
    }
    if (await pp.locator(".hero.is-turn").isVisible().catch(() => false)) await pp.locator(".cbtn-call").click({ timeout: 1000 }).catch(() => {});
    await sleep(300);
  }
  const ptext = seen ? (await pp.getByTestId("practice-moment").innerText()).replace(/\s+/g, " ") : "";
  ev.practice = { toast_seen: seen, toast_text: ptext.slice(0, 240), toast_has_claim: seen && (await pp.getByTestId("practice-moment").getByRole("button", { name: /claim/i }).count()) > 0 };
  await pp.goto(`${APP}/profile`);
  await pp.getByTestId("collection").waitFor({ timeout: 30_000 });
  const pc = pp.getByTestId("practice-card");
  ev.practice.cards = await pc.count();
  ev.practice.section_label = await pp.getByText("Practice moments · cannot be minted").isVisible().catch(() => false);
  ev.practice.claim_buttons_on_practice = await pp.locator("[data-testid=practice-card] button").count();
  ev.checks.practice = { pass: seen && /cannot become cards/.test(ptext) && !ev.practice.toast_has_claim && ev.practice.cards > 0 && ev.practice.section_label && ev.practice.claim_buttons_on_practice === 0 };
} catch (e) {
  fail("practice", e);
}

// ---- 7. no secrets in the service log or the pages ----
{
  const log = fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").slice(logStart) : "";
  const secretForms = [Buffer.from(operator.secretKey).toString("base64"), JSON.stringify(Array.from(operator.secretKey)).slice(1, 60), Buffer.from(operator.secretKey).toString("hex"), base58.deserialize(operator.secretKey)[0]];
  const html = await ctx.pages()[0].content().catch(() => "");
  const where = { log, console: errors.join("\n"), html };
  const leaks = Object.entries(where).flatMap(([k, text]) => [...secretForms.filter((f) => text.includes(f)).map(() => `${k}: operator secret`), ...(/[?&]token=(?!\[removed\])[^&\s"']{8,}/.test(text) ? [`${k}: PER token`] : [])]);
  const events = log.split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { unparsed: true }; } });
  const minted = events.filter((e) => e.event === "minted");
  const allowed = new Set(["process", "event", "wallet", "moment", "table", "hand", "asset", "signature", "name", "attributes"]);
  ev.secrets = { log_lines: events.length, minted_events: minted.length, leaks, minted_fields_public_only: minted.every((e) => Object.keys(e).every((k) => allowed.has(k))), operator_path_in_log: operatorRef ? log.includes(operatorRef) : false };
  ev.checks.no_secrets = { pass: leaks.length === 0 && ev.secrets.minted_fields_public_only && !ev.secrets.operator_path_in_log };
}

await closeBrowser();
const lamports1 = await sol();
ev.cost = { operator_sol_spent: (lamportsOp0 - (await opSol())) / 1e9, sponsor_sol_spent: (lamports0.sponsor - lamports1.sponsor) / 1e9, faucet_sol_spent: (lamports0.faucet - lamports1.faucet) / 1e9 };
ev.console_errors = errors.length;
ev.pass = ["chain", "idempotent", "collection", "practice", "no_secrets"].every((k) => ev.checks[k]?.pass) && !ev.checks.live && ev.service.authority_is_operator;

const all = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : {
  note: "Play the Market, Phase C: moment cards. Cosmetic Metaplex Core assets on base-layer devnet, minted by the moments operator when a player claims a moment found in public settled-hand data. No cards, keys or tokens are recorded. Failed runs are kept.",
  versions: { "@metaplex-foundation/mpl-core": "1.10.0", "@metaplex-foundation/umi": "1.6.0", "@metaplex-foundation/umi-bundle-defaults": "1.6.0" },
  runs: [],
};
all.runs.push(ev);
fs.writeFileSync(OUT, JSON.stringify(all, null, 2) + "\n");
console.log(JSON.stringify(ev, null, 1));
if (errors.length && !ev.pass) console.log(errors.slice(0, 10).join("\n"));
process.exit(ev.pass ? 0 : 1);
