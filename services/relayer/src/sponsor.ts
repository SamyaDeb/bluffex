// Pays the rent that players, who hold no SOL, need on base (G16, G27, G28).
//   POST /sponsor {kind, wallet, …} → a transaction built here and signed as payer only.
//   POST /delegate-table {wallet, id} → delegates the ten accounts of a table it paid for.
//   POST /pay-withdrawal {wallet, nonce} → pays a withdrawal the PER has committed.
// It never signs a transaction that a client built.
import { createAssociatedTokenAccountIdempotentInstruction } from "@solana/spl-token";
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import {
  ataKey, Base, custody, decode, decodeSessionToken, DELEGATION_PROGRAM, gameError, keypairSigner, ledgerKey, MAX_SESSION_SECONDS, Per, PROGRAM_ID, session as sessionKeys, SESSION_KEYS_PROGRAM, sessionTokenKey,
  sponsoredInstructions, type SponsorRequest, TableInstructions, TableKeys, withdrawalKey,
} from "@bluffex/protocol";
import path from "node:path";
import { envNumber, keyFromRef, lock, logger, onStop, readJson, reason, startUp, stateDir, urls, writeFile } from "./common.ts";
import { Refused, serve, tooMany, u64Field, walletField } from "./http.ts";
import { Limits } from "./limits.ts";

const log = logger("sponsor"), base = new Base(urls().base), payer = keyFromRef("SPONSOR_SIGNER_REF"), me = payer.publicKey;
const floor = envNumber("SOL_FLOOR", 0.01) * 1e9, cap = envNumber("SPONSOR_HOURLY_CAP", 120), perWallet = envNumber("LIMIT_PER_WALLET", 1), perIp = envNumber("LIMIT_PER_IP", 5);
// Tables cost several players' worth of rent (G28), so they have tighter limits of their own.
const table = { perWallet: envNumber("TABLE_LIMIT_PER_WALLET", 1), perIp: envNumber("TABLE_LIMIT_PER_IP", 2), cap: envNumber("TABLE_HOURLY_CAP", 6), reserve: envNumber("TABLE_RESERVE_SOL", 0.05) * 1e9 }; // a table cost 0.0405 SOL on devnet
lock("sponsor"); // the counts live in this process
const { mint } = await startUp(base, [payer]);
const per = await Per.connect(urls().per, null), limits = new Limits(stateDir(), "sponsor");
/** Ids of the tables this sponsor paid for: only those does it delegate. Public values only. */
const tablesFile = path.join(stateDir(), "sponsor-tables.json"), tables = new Set(readJson<string[]>(tablesFile, []));
setInterval(() => limits.forget(), 60_000).unref();

/** If the sponsor were also the wallet, its signature as payer would count as the player's. */
function player(body: Record<string, unknown>, name: string): PublicKey {
  const key = walletField(body, name);
  if (key.equals(me)) throw new Refused(400, `${name} is not a player's key`);
  return key;
}
function parse(body: Record<string, unknown>): SponsorRequest {
  const wallet = player(body, "wallet");
  switch (body.kind) {
    case "ledger": return { kind: "ledger", wallet, session: player(body, "session") };
    case "session": {
      const validUntil = Number(u64Field(body, "validUntil")), left = validUntil - Date.now() / 1000;
      if (left < 60 || left > MAX_SESSION_SECONDS) throw new Refused(400, "validUntil is out of range");
      return { kind: "session", wallet, session: player(body, "session"), validUntil };
    }
    case "deposit": return { kind: "deposit", wallet, amount: u64Field(body, "amount"), nonce: u64Field(body, "nonce") };
    case "withdrawal": return { kind: "withdrawal", wallet, nonce: u64Field(body, "nonce") };
    case "table": return { kind: "table", wallet, id: u64Field(body, "id"), botsAllowed: body.botsAllowed !== false };
    default: throw new Refused(400, "unknown kind");
  }
}
/** The PER shows permissions to members only. But this process reads as a stranger, so a
 *  delegated ledger that it cannot see is a private one. */
async function hasPrivateLedger(wallet: PublicKey) {
  const ledger = ledgerKey(wallet);
  if (!(await base.owner(ledger))?.equals(DELEGATION_PROGRAM)) return false;
  return (await per.account(ledger)) === null;
}
async function enoughSol(more = 0) {
  if ((await base.balance(me)) < floor + more) throw new Refused(503, "the sponsor is out of SOL");
}
function count(kind: string, wallet: PublicKey, ip: string) {
  const rules = kind === "table" ? { perWallet: table.perWallet, perIp: table.perIp, total: cap, kindTotal: table.cap } : { perWallet, perIp, total: cap };
  const t = limits.take(kind, wallet.toBase58(), ip, rules);
  if (!t.ok) throw tooMany(t.limit, t.retryAfter);
  return t.undo;
}

serve(envNumber("SPONSOR_PORT", 8788), {
  "POST /sponsor": async (body, ip) => {
    const r = parse(body);
    await enoughSol(r.kind === "table" ? table.reserve : 0);
    // A deposit is useless, and not private, before the ledger has its permission (G25).
    if (r.kind === "deposit" && !(await hasPrivateLedger(r.wallet))) throw new Refused(409, "open the ledger first");
    const undo = count(r.kind, r.wallet, ip);
    const latest = await base.retry(() => base.connection.getLatestBlockhash()).catch((e) => {
      undo();
      throw e;
    });
    const tx = new Transaction({ feePayer: me, ...latest }).add(...sponsoredInstructions(r, me, mint));
    // Without the player's signature nothing can land, so a refusal here costs nothing.
    const { value } = await simulate(tx).catch((e) => {
      undo();
      throw e;
    });
    if (value.err) {
      undo();
      throw new Refused(409, gameError(value.err).name);
    }
    tx.partialSign(payer);
    if (r.kind === "table" && !tables.has(r.id.toString())) {
      tables.add(r.id.toString());
      writeFile(tablesFile, JSON.stringify([...tables]));
    }
    log("signed", { kind: r.kind, wallet: r.wallet.toBase58(), signature: bs58.encode(tx.signature!), ...(r.kind === "table" ? { table: r.id.toString() } : {}) });
    return { transaction: tx.serialize({ requireAllSignatures: false }).toString("base64") };
  },
  "POST /delegate-table": async (body) => {
    // Delegation needs only the payer's signature, so the sponsor sends it itself, and only
    // for a table it paid for whose host is the asking wallet. Repeating it is harmless.
    const wallet = player(body, "wallet"), id = u64Field(body, "id");
    if (!tables.has(id.toString())) throw new Refused(409, "the sponsor did not pay for this table");
    const keys = new TableKeys(id), first = await base.account(keys.table);
    if (!first) throw new Refused(409, "the table is not created yet");
    if (!decode("Table", first.data).host.equals(wallet)) throw new Refused(409, "not the host of this table");
    const todo: TransactionInstruction[] = [];
    for (const { target, instruction } of new TableInstructions(keys, PublicKey.default).delegateAll(me))
      if ((await base.owner(target))?.equals(PROGRAM_ID)) todo.push(instruction);
    if (todo.length) await enoughSol();
    const signatures: string[] = [];
    for (let i = 0; i < todo.length; i += 4) signatures.push(await base.send(todo.slice(i, i + 4), [keypairSigner(payer)])); // four fit in one transaction
    if (signatures.length) log("table_delegated", { table: id.toString(), signatures });
    return { signatures };
  },
  "POST /pay-withdrawal": async (body, ip) => {
    const wallet = player(body, "wallet"), nonce = u64Field(body, "nonce"), a = await base.account(withdrawalKey(wallet, nonce));
    if (!a?.owner.equals(PROGRAM_ID)) throw new Refused(409, "the request is not back on base yet");
    const request = decode("WithdrawalRequest", a.data);
    if (request.paid || request.amount === 0n) throw new Refused(409, "nothing to pay");
    await enoughSol();
    const undo = count("payment", wallet, ip), to = ataKey(wallet, mint);
    try {
      const signature = await base.send([createAssociatedTokenAccountIdempotentInstruction(me, to, wallet, mint), custody.payWithdrawal(wallet, mint, nonce)], [keypairSigner(payer)]);
      log("paid", { wallet: wallet.toBase58(), signature });
      return { signature };
    } catch (e) {
      undo(); // the program pays a request once, however often this is sent
      throw e;
    }
  },
}, log);

async function simulate(tx: Transaction): Promise<{ value: { err: unknown } }> {
  const wire = tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64");
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "simulateTransaction", params: [wire, { encoding: "base64", sigVerify: false, commitment: "confirmed" }] });
  return base.retry(async () => {
    const r = await fetch(urls().base, { method: "POST", headers: { "content-type": "application/json" }, body });
    const j = (await r.json().catch(() => ({}))) as { result?: { value: { err: unknown } } };
    if (!j.result) throw new Error(`${r.status === 200 ? 503 : r.status} from the RPC`); // `retry` looks for the number
    return j.result;
  });
}

/** Session tokens that have run out can be closed by anyone; the rent comes back here. */
async function reclaim() {
  const found = await base.retry(() => base.connection.getProgramAccounts(SESSION_KEYS_PROGRAM, { filters: [{ memcmp: { offset: 40, bytes: PROGRAM_ID.toBase58() } }, { memcmp: { offset: 104, bytes: me.toBase58() } }] }));
  for (const { account, pubkey } of found) {
    const t = decodeSessionToken(Uint8Array.from(account.data));
    if (t.validUntil > Date.now() / 1000 - 120 || !sessionTokenKey(t.sessionSigner, t.authority).equals(pubkey)) continue;
    await base.send([sessionKeys.revoke(t.authority, t.sessionSigner, me, true)], [keypairSigner(payer)]).then((signature) => log("session_closed", { signature }));
  }
}
const tidy = () => reclaim().catch((e) => log("reclaim_failed", { reason: reason(e) }));
tidy();
setInterval(tidy, 15 * 60_000).unref();
onStop();
