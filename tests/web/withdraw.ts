// C7 and Play the Market Phase A. Browser A withdraws 5 test USDC on the wallet page, then 1
// more from the table's top bar ("Withdraw to my wallet"). Each time the page must show the
// receipt ("You walked away with X USDC") only after the payment is confirmed, with the
// payment's signature, an explorer link to it, and the wallet's token balance as the chain
// reads it. This script checks every one of those against the chain itself.
import { HOUSE, APP, appendEvidence, closeBrowser, context, sol, watchConsole } from "./lib.ts";
import * as P from "../devnet/lib.ts";
import { PublicKey } from "@solana/web3.js";
import type { Page } from "playwright";

const ev: any = {}, before = await sol(), A = await context(`${P.DIR}/web-A.json`), a = await A.newPage(), errors = watchConsole(a, "A");
const n = (s: string | null) => Number((s ?? "").replace(/[^\d.]/g, ""));

/** Reads the receipt on the page and checks it against the chain. */
async function checkReceipt(page: Page, amount: number, ata: PublicKey) {
  const r: any = {};
  const receipt = page.getByTestId("receipt");
  await receipt.waitFor({ timeout: 150_000 });
  r.text_ok = /You walked away with/.test((await receipt.textContent()) ?? "");
  r.amount_shown = n(await page.getByTestId("receipt-amount").textContent());
  const tx = page.getByTestId("receipt-tx"), signature = (await tx.getAttribute("data-signature")) ?? "", href = (await tx.getAttribute("href")) ?? "";
  r.signature_prefix = signature.slice(0, 8);
  r.tx_link_ok = href === `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
  r.account_link_ok = (await page.getByTestId("receipt-account").getAttribute("href")) === `https://explorer.solana.com/address/${ata.toBase58()}?cluster=devnet`;
  // The chain's own word on the signature, from this script's connection.
  const st = (await P.base.connection.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
  r.chain_status = st ? (st.err ? "failed" : st.confirmationStatus) : "not found";
  const tokensShown = BigInt((await page.getByTestId("receipt-wallet-tokens").getAttribute("data-units")) ?? "-1");
  const tokensChain = await P.base.tokens(ata);
  r.balance_shown = Number(tokensShown) / 1e6;
  r.balance_chain = Number(tokensChain) / 1e6;
  // The chain may have moved on only if something else paid in since; equal is expected.
  r.balance_matches_chain = tokensShown === tokensChain;
  // The transaction must touch this wallet's token account.
  const t = await P.base.connection.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  const keys = t?.transaction.message.getAccountKeys().staticAccountKeys.map((k) => k.toBase58()) ?? [];
  r.tx_pays_this_wallet = keys.includes(ata.toBase58());
  const pre = t?.meta?.preTokenBalances?.find((b) => b.owner && keys[b.accountIndex] === ata.toBase58());
  const post = t?.meta?.postTokenBalances?.find((b) => keys[b.accountIndex] === ata.toBase58());
  r.tx_amount = post ? (Number(post.uiTokenAmount.amount) - Number(pre?.uiTokenAmount.amount ?? 0)) / 1e6 : null;
  r.pass = r.text_ok && r.amount_shown === amount && r.tx_link_ok && r.account_link_ok && (r.chain_status === "confirmed" || r.chain_status === "finalized") && r.balance_matches_chain && r.tx_pays_this_wallet && r.tx_amount === amount;
  return r;
}

try {
  await a.goto(`${APP}/wallet`);
  await a.waitForFunction(() => /\d/.test(document.querySelector("[data-testid=wallet-tokens]")?.textContent ?? "") && /\d/.test(document.querySelector("[data-testid=private-balance]")?.textContent ?? ""), null, { timeout: 30_000 });
  const wallet = new PublicKey((await a.getByTestId("wallet-address").textContent())!.trim()), ata = P.ataKey(wallet, P.mintKey());
  const chainBefore = await P.base.tokens(ata), pageBefore = n(await a.getByTestId("wallet-tokens").textContent());
  await a.getByLabel("Amount", { exact: true }).fill("5");
  const t = Date.now();
  await a.getByTestId("withdraw").click();
  await a.getByTestId("wallet-msg").waitFor({ timeout: 150_000 });
  ev.ms_to_paid = Date.now() - t;
  const msg = (await a.getByTestId("wallet-msg").textContent()) ?? "";
  ev.message_ok = /Withdrawn/.test(msg);
  ev.signature_prefix = msg.match(/Paid in (\w+)/)?.[1] ?? null;
  ev.receipt_wallet_page = await checkReceipt(a, 5, ata);
  await a.getByTestId("wallet-busy").waitFor({ state: "detached", timeout: 30_000 });
  ev.page_tokens = { before: pageBefore, after: n(await a.getByTestId("wallet-tokens").textContent()) };
  ev.chain_tokens = { before: Number(chainBefore) / 1e6, after: Number(await P.base.tokens(ata)) / 1e6 };
  ev.arrived = ev.chain_tokens.after - ev.chain_tokens.before === 5 && ev.page_tokens.after - ev.page_tokens.before === 5;

  // From the table: the top bar's "Withdraw" opens the same flow.
  await a.goto(`${APP}/t/${HOUSE}`);
  await a.getByTestId("live-table").waitFor({ timeout: 60_000 });
  await a.getByTestId("hud-withdraw").click();
  await a.getByTestId("withdraw-dialog").waitFor();
  await a.waitForFunction(() => /\d/.test(document.querySelector("[data-testid=dialog-available]")?.textContent ?? ""), null, { timeout: 30_000 });
  await a.getByTestId("dialog-amount").fill("1");
  const t2 = Date.now();
  await a.getByTestId("dialog-withdraw").click();
  ev.receipt_table_top_bar = await checkReceipt(a, 1, ata);
  ev.receipt_table_top_bar.ms_to_receipt = Date.now() - t2;
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
  ev.console_errors = errors.slice(0, 10);
}
const end = await sol();
ev.lamports = { sponsor: before.sponsor - end.sponsor, faucet: before.faucet - end.faucet };
ev.pass = !ev.failed && ev.message_ok && ev.arrived && ev.receipt_wallet_page?.pass && ev.receipt_table_top_bar?.pass;
console.log(JSON.stringify(ev, null, 1));
appendEvidence("withdraw", ev);
await A.close(); await closeBrowser();
process.exit(ev.pass ? 0 : 1);
