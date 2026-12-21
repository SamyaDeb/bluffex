// Creates the test USDC mint, the config, two private ledgers with deposits, and one
// table that allows bots. Every step is skipped if it is already done. Players hold no SOL (G16).
import { createAssociatedTokenAccountIdempotentInstruction, createInitializeMint2Instruction, createMintToInstruction, MINT_SIZE } from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  admin, ataKey, base, configKey, custody, delegated, deployer, gameTable, houseKey, isNobody, ledgerKey, load, log, mintKey, nextNonce, observer, onBase, PER_CORE_VERSION, permissionKey, QUEUE,
  saveState, state, TEE_VALIDATOR, ticketKey, TOKEN_PROGRAM, USDC, waitFor,
} from "./lib.ts";

const players = [load("player-a"), load("player-b")], DEPOSIT = 100n * USDC, payer = deployer.publicKey;
const sigs: Record<string, string> = {};
const run = async (name: string, f: () => Promise<string>) => log(name, (sigs[name] = await f()));

const D = await observer(deployer), version = await D.call("getVersion");
if (version.core !== PER_CORE_VERSION) throw new Error("unexpected validator version: " + JSON.stringify(version));
const before = await base.balance(payer);

if (!state.mint) {
  const mint = Keypair.generate(); // only its address is needed afterwards
  await run("create_mint", async () => onBase([
    SystemProgram.createAccount({ fromPubkey: payer, newAccountPubkey: mint.publicKey, space: MINT_SIZE, lamports: await base.connection.getMinimumBalanceForRentExemption(MINT_SIZE), programId: TOKEN_PROGRAM }),
    createInitializeMint2Instruction(mint.publicKey, 6, payer, null)], [mint]));
  state.mint = mint.publicKey.toBase58();
  saveState();
}
const mint = mintKey();
if (!(await base.owner(configKey))) await run("init_config", () => onBase([admin.initConfig({ authority: payer, payer, mint, botOperator: load("bot-operator").publicKey, validator: TEE_VALIDATOR, oracleQueue: QUEUE })]));
if (!(await delegated(houseKey))) await run("delegate_house", () => onBase([admin.delegateHouse(payer)]));

for (const [i, p] of players.entries()) {
  const w = p.publicKey, name = "ab"[i], ata = ataKey(w, mint), ledger = ledgerKey(w);
  if (!(await base.owner(ata))) await run(`faucet_${name}`, () => onBase([createAssociatedTokenAccountIdempotentInstruction(payer, ata, w, mint), createMintToInstruction(mint, ata, payer, 500n * USDC)]));
  if (!(await base.owner(ledger))) await run(`init_ledger_${name}`, () => onBase([custody.initLedger(w, payer, PublicKey.default)], [p]));
  if (!(await delegated(ledger))) await run(`delegate_ledger_${name}`, () => onBase([custody.delegateLedger(w, payer)]));
  const O = await observer(p);
  if (!(await O.account(permissionKey(ledger)))) {
    if (!(await waitFor(() => O.account(ledger), 30_000))) throw new Error("ledger not on the PER");
    await run(`ledger_permission_${name}`, async () => (await D.send([custody.initLedgerPermission(w)])).signature);
  }
  const l = await O.read("PlayerLedger", ledger);
  if (!l) throw new Error("the owner cannot read their own ledger");
  if (l.available === 0n && isNobody(l.table) && (await base.tokens(ata)) === 500n * USDC) {
    const n = nextNonce();
    await run(`deposit_${name}`, () => onBase([custody.deposit(w, payer, mint, DEPOSIT, n), custody.delegateTicket(w, payer, n)], [p]));
    if (!(await waitFor(() => D.account(ticketKey(w, n)), 30_000))) throw new Error("ticket not on the PER");
    await run(`credit_${name}`, async () => (await D.send([custody.creditDeposit(w, n)])).signature);
  }
}

if (!state.table) {
  state.table = nextNonce().toString();
  saveState();
}
const { keys, ix } = gameTable();
if (!(await base.owner(keys.table))) await run("create_table", () => onBase([ix.create(payer, payer, true)]));
for (let s = 0; s < 4; s++) if (!(await base.owner(keys.cards[s]))) await run(`create_seat_${s}`, () => onBase([ix.createSeat(payer, s)]));
for (const [n, { target, instruction }] of ix.delegateAll(payer).entries()) if (!(await delegated(target))) await run(`delegate_${n}`, () => onBase([instruction]));
if (!(await waitFor(() => D.account(keys.table), 30_000))) throw new Error("table not on the PER");
const permissions = async () => (await D.read("Table", keys.table))!.permissions;
for (let s = 0; s < 4; s++) if (!((await permissions()) & (17 << s))) await run(`permissions_${s}`, async () => (await D.send([ix.initPermissions(s)])).signature);
if (Object.keys(sigs).length) log("signatures", JSON.stringify(sigs));
log("permissions", await permissions(), "table", keys.table.toBase58(), "mint", mint.toBase58());
log("lamports spent", before - (await base.balance(payer)));
process.exit(0);
