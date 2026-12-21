// The faucet, the sponsor and the health page, with the default limits (five per IP per
// hour, one per wallet; tables two per IP): a new player with an empty wallet gets test
// USDC, opens a ledger, deposits, gets a session and withdraws, and never holds SOL. Then
// what must be refused. The sponsor counts a request when it signs, so its same-network
// refusals are reached with transactions that are signed but never sent, which cost
// nothing; the faucet's are real mints. Evidence: evidence/devnet/relayer-services.json
import { Keypair } from "@solana/web3.js";
import { appendRun, ataKey, base, DIR, errMsg, keypairSigner, ledgerKey, load, log, mintKey, observer, RelayerClient, sleep, USDC, verifyTee, TEE_URL, WalletFlows } from "./lib.ts";
import { FAUCET, HEALTH, SPONSOR, Stack } from "./stack.ts";
import * as P from "@bluffex/protocol";
import fs from "node:fs";

const stack = new Stack("services"), ev: any = { limits: "defaults: per hour, 1 per wallet and 5 per IP for each kind; tables 1 per wallet and 2 per IP" };
for (const f of fs.readdirSync(stack.dir)) if (/-limits\.json$/.test(f)) fs.rmSync(`${stack.dir}/${f}`); // this test's own counts
const payers = { faucet: load("faucet-payer").publicKey, sponsor: load("sponsor").publicKey };
const sol = async () => ({ faucet: await base.balance(payers.faucet), sponsor: await base.balance(payers.sponsor) });
const fails = (p: Promise<unknown>) => p.then(() => "ACCEPTED", (e) => errMsg(e));
try {
  stack.faucet(), stack.sponsor(), stack.health();
  await Promise.all(["faucet", "sponsor", "health"].map((n) => stack.wait(n, "listening", 30_000)));
  ev.attestation = (await verifyTee(TEE_URL)).status;
  const wallet = Keypair.generate(), w = wallet.publicKey, client = new RelayerClient(FAUCET, SPONSOR), flows = new WalletFlows(await observer(wallet), base, client, mintKey()), key = Keypair.generate();
  const cost: Record<string, number> = {}, timed: Record<string, number> = {};
  const step = async (name: string, f: () => Promise<unknown>) => {
    const a = await sol(), t = Date.now();
    await f();
    timed[name] = Date.now() - t;
    await sleep(1500);
    const b = await sol();
    cost[name] = a.faucet - b.faucet + a.sponsor - b.sponsor;
    log(name, cost[name], "lamports", timed[name], "ms");
  };
  ev.wallet = w.toBase58();
  await step("faucet", () => client.faucet(w));
  const early = await fails(client.sponsored({ kind: "deposit", wallet: w, amount: USDC, nonce: 1n }));
  await step("ledger", () => flows.openLedger(key.publicKey));
  await step("deposit", () => flows.deposit(50n * USDC, 1n));
  const validUntil = Math.floor(Date.now() / 1000) + 3600;
  await step("session", async () => (await flows.createSession(keypairSigner(key), validUntil), await flows.useSession(key.publicKey, null)));
  const ledger = await (await observer(key)).read("PlayerLedger", ledgerKey(w));
  await step("withdrawal", () => flows.withdraw(50n * USDC, 1n));
  ev.new_player = {
    lamports: cost, milliseconds: timed, lamports_to_first_seat: cost.faucet + cost.ledger + cost.deposit + cost.session,
    session_key_reads_ledger: ledger?.available === 50n * USDC, wallet_sol: await base.balance(w), tokens_after: (await base.tokens(ataKey(w, mintKey()))).toString(),
  };

  const other = Keypair.generate().publicKey, post = (url: string, body: unknown) => fetch(url, { method: "POST", body: JSON.stringify(body) }).then(async (r) => `${r.status} ${((await r.json()) as any).error ?? "ACCEPTED"}`);
  const refused: any = { deposit_before_ledger: early };
  refused.same_wallet_again = await fails(client.faucet(w));
  // Four more wallets on the same network make five; the sixth waits.
  ev.faucet_accepted_from_one_ip = 1 + (await Promise.all([1, 2, 3, 4].map(() => client.faucet(Keypair.generate().publicKey).then(() => 1, () => 0)))).reduce((a, b) => a + b, 0);
  refused.other_wallet_same_ip = await fails(client.faucet(other));
  await stack.kill("faucet");
  let since = Date.now();
  stack.faucet();
  await stack.wait("faucet", "listening", 30_000, since);
  refused.after_kill_and_restart = await fails(client.faucet(w));
  const second = stack.faucet("faucet-2", { FAUCET_PORT: "28797" });
  refused.second_faucet_process = await new Promise((r) => second.once("exit", (code) => r(code ? `exit code ${code}` : "RAN")));
  const admin = new Stack("services-admin").sponsor("sponsor-as-admin", { SPONSOR_SIGNER_REF: `file:${DIR}/deployer.json`, SPONSOR_PORT: "28798" });
  refused.admin_key_in_a_relayer_process = await new Promise((r) => admin.once("exit", (code) => r(code ? `exit code ${code}` : "RAN")));
  refused.sponsor_as_player = await post(`${SPONSOR}/sponsor`, { kind: "withdrawal", wallet: payers.sponsor.toBase58(), nonce: "1" });
  refused.sponsor_as_session = await post(`${SPONSOR}/sponsor`, { kind: "session", wallet: other.toBase58(), session: payers.sponsor.toBase58(), validUntil: String(validUntil) });
  refused.client_built_transaction = await post(`${SPONSOR}/sponsor`, { transaction: "AQ==", wallet: other.toBase58() });
  refused.session_longer_than_7_days = await post(`${SPONSOR}/sponsor`, { kind: "session", wallet: other.toBase58(), session: key.publicKey.toBase58(), validUntil: String(validUntil + 8 * 86_400) });
  refused.pay_twice = await fails(client.payWithdrawal(w, 1n));
  // Session renewal (A3): one session per wallet per hour, and the web app's sessions last 24 h.
  refused.second_session_same_wallet = await fails(client.sponsored({ kind: "session", wallet: w, session: Keypair.generate().publicKey, validUntil: Math.floor(Date.now() / 1000) + 86_400 }));
  const signedOnly = async (n: number, make: () => Parameters<RelayerClient["sponsored"]>[0]) => (await Promise.all(Array.from({ length: n }, () => client.sponsored(make()).then(() => 1, () => 0)))).reduce((a, b) => a + b, 0);
  ev.ledgers_signed_for_one_ip = 1 + (await signedOnly(4, () => ({ kind: "ledger", wallet: Keypair.generate().publicKey, session: Keypair.generate().publicKey })));
  refused.ledger_limit = await fails(client.sponsored({ kind: "ledger", wallet: other, session: key.publicKey }));
  const table = () => ({ kind: "table" as const, wallet: Keypair.generate().publicKey, id: P.readU64(P.randomBytes(8), 0) >> 1n, botsAllowed: true });
  ev.tables_signed_for_one_ip = await signedOnly(2, table);
  refused.third_table_same_ip = await fails(client.sponsored(table()));
  refused.delegate_table_not_paid_for = await fails(client.delegateTable(other, 1n));
  ev.refused = refused;
  ev.limit_files_hold_no_address = fs.readdirSync(stack.dir).filter((f) => /-limits\.json$/.test(f)).every((f) => !/127\.0\.0\.1|::1/.test(fs.readFileSync(`${stack.dir}/${f}`, "utf8")) && !fs.readFileSync(`${stack.dir}/${f}`, "utf8").includes(w.toBase58()));
  await sleep(3_100);
  ev.health = await (await fetch(HEALTH)).json();
  ev.pass = Object.values(refused).every((x) => !String(x).includes("ACCEPTED") && x !== "RAN") && ev.faucet_accepted_from_one_ip === 5 && ev.ledgers_signed_for_one_ip === 5 && ev.tables_signed_for_one_ip === 2 && ev.new_player.session_key_reads_ledger && ev.new_player.wallet_sol === 0 && ev.new_player.tokens_after === String(100n * USDC) && ev.limit_files_hold_no_address && ev.health.status === "ok" && ev.health.sol_status !== undefined;
} catch (e) {
  ev.failed = errMsg(e);
} finally {
  await stack.stopAll();
  ev.left_lamports = await sol();
  appendRun("relayer-services.json", "Phase 7 faucet, sponsor and health, run locally against devnet and devnet-tee. Every run is appended.", ev);
  console.log(JSON.stringify(ev, null, 1));
  process.exit(ev.pass ? 0 : 1);
}
