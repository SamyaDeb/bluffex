// Moments service (Play the Market, Phase C). Reads only public data, the way services/progress
// does: each table's Table and Hand accounts on the PER, with no login. Finds moments in every
// settled hand once (`Hand.lastResult`), and mints a cosmetic Metaplex Core card on base-layer
// devnet when the player claims one with a signature from the seat's wallet.
//   POST /moments { wallet }                   → what the wallet earned, the message to sign for each
//   POST /claim   { wallet, moment, signature } → mints once; again returns the same asset
//   GET  /health                               → what it has counted, the operator's SOL; warns below 10 cards' cost
// Limits (guard.ts): per IP and per wallet on both POSTs, and a global hourly cap on new mints.
// Bots (the program's `Seat.isBot`) earn nothing. The cards never change play or odds, and are
// never sold. The operator key comes from MOMENTS_OPERATOR_REF=file:/path and is never printed.
// Local only: listens on 127.0.0.1 unless LISTEN_HOST says otherwise.
import { join } from "node:path";
import { decode, isNobody, openTables, Per, TableKeys } from "@bluffex/protocol";
import { env, envNumber, keyFromRef, logger, onStop, readJson, reason, stateDir, writeFile } from "../../relayer/src/common.ts";
import { Refused, serve, walletField } from "../../relayer/src/http.ts";
import { countMoments, emptyMoments, type MomentsState } from "@/game/moments";
import { ClaimError, Claims, listFor, type ClaimStore } from "./claim.ts";
import { DEFAULT_RULES, Guard, solWarning, type GuardRules } from "./guard.ts";
import { CoreMinter } from "./mint.ts";
import { publicHand } from "./read.ts";

const log = logger("moments");
const file = join(stateDir(), "moments.json");
const saved = readJson<{ state: MomentsState; minted: ClaimStore["minted"] }>(file, { state: emptyMoments(), minted: {} });
const store: ClaimStore = {
  state: { ...emptyMoments(), ...saved.state },
  minted: saved.minted ?? {},
  save: () => writeFile(file, JSON.stringify(store, (_, v) => (typeof v === "bigint" ? v.toString() : v))),
};
const only = env("MOMENTS_TABLES", "").split(",").filter(Boolean).map((x) => BigInt(x));
const every = envNumber("MOMENTS_POLL_MS", 1500);
const minter = new CoreMinter(env("SOLANA_RPC", "https://api.devnet.solana.com"), keyFromRef("MOMENTS_OPERATOR_REF"), (m) => {
  const base = env("MOMENTS_URI_BASE", "");
  return base ? `${base.replace(/\/$/, "")}/${m}.json` : "";
});
const d = DEFAULT_RULES;
const rules: GuardRules = {
  list: { perWallet: envNumber("MOMENTS_LIMIT_PER_WALLET", d.list.perWallet), perIp: envNumber("MOMENTS_LIMIT_PER_IP", d.list.perIp), total: envNumber("MOMENTS_HOURLY_CAP", d.list.total) },
  claim: { perWallet: envNumber("CLAIM_LIMIT_PER_WALLET", d.claim.perWallet), perIp: envNumber("CLAIM_LIMIT_PER_IP", d.claim.perIp), total: envNumber("CLAIM_HOURLY_CAP", d.claim.total) },
  mintsPerHour: envNumber("MINT_HOURLY_CAP", d.mintsPerHour),
  cardCostSol: envNumber("CARD_COST_SOL", d.cardCostSol),
};
const guard = new Guard(stateDir(), rules);
setInterval(() => guard.forget(), 60_000).unref();
const claims = new Claims(store, minter, log, (w) => guard.mint(w));
let per: Per | null = null, passes = 0, lastError: string | null = null;

async function pass() {
  per ??= await Per.connect(env("PER_RPC", "https://devnet-tee.magicblock.app"), null); // no signer: public data only
  const ids = only.length ? only : (await openTables(per)).map((t) => t.id);
  if (!ids.length) return;
  const accts = await per.accounts(ids.flatMap((id) => [new TableKeys(id).table, new TableKeys(id).hand]));
  let changed = false;
  ids.forEach((id, i) => {
    const t = accts[2 * i], h = accts[2 * i + 1];
    if (!t || !h) return;
    const table = decode("Table", t.data), hand = decode("Hand", h.data);
    const seats = table.seats.map((s) => (isNobody(s.wallet) ? { wallet: "", isBot: false } : { wallet: s.wallet.toBase58(), isBot: s.isBot }));
    const res = countMoments(store.state, publicHand(id, hand.lastResult), seats);
    if (!res) return;
    changed = true;
    // public facts only: wallets, moment names, the table and hand number
    if (res.earned.length || res.bots.length || res.unclassified.length)
      log("counted", { table: id.toString(), hand: hand.lastResult.handNumber.toString(), earned: res.earned, bots_skipped: res.bots, unclassified: res.unclassified });
  });
  if (changed) store.save();
  passes++;
}

async function loop() {
  for (;;) {
    await pass().then(() => (lastError = null), (e) => {
      lastError = reason(e);
      per = null;
      log("pass_failed", { reason: lastError });
    });
    await new Promise((r) => setTimeout(r, every));
  }
}

serve(envNumber("MOMENTS_PORT", 8791), {
  "POST /moments": async (body, ip) => {
    const wallet = walletField(body, "wallet").toBase58();
    guard.request("list", wallet, ip);
    return { ...listFor(store, wallet), authority: minter.authority };
  },
  "POST /claim": async (body, ip) => {
    guard.request("claim", walletField(body, "wallet").toBase58(), ip);
    try {
      return await claims.claim(String(body.wallet ?? ""), String(body.moment ?? ""), String(body.signature ?? ""));
    } catch (e) {
      if (e instanceof ClaimError) throw new Refused(e.status, e.message);
      throw e;
    }
  },
  "GET /health": async () => {
    if (lastError) throw new Refused(503, "cannot read the tables now");
    const minted = Object.values(store.minted).reduce((n, m) => n + Object.keys(m).length, 0);
    const sol = await minter.balanceSol().catch(() => null);
    const warning = solWarning(sol, rules);
    return { status: warning ? "warn" : "ok", warning, passes, tables_counted: Object.keys(store.state.counted).length, wallets: Object.keys(store.state.wallets).length, minted, authority: minter.authority, operator_sol: sol };
  },
}, log);
log("operator", { authority: minter.authority }); // the public address only
loop();
onStop();
