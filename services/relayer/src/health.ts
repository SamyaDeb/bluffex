// GET /health → public facts only. "down" (HTTP 503) if no hand could be played now.
import { PublicKey } from "@solana/web3.js";
import { Base, betweenHands, CLOCK, decode, decodeClock, decodeFeed, isNobody, openTables, Per, PER_CORE_VERSION, SOL_USD_FEED, TableKeys, verifyTee } from "@bluffex/protocol";
import { env, envNumber, logger, onStop, reason, urls } from "./common.ts";
import { funding } from "./funding.ts";
import { serve } from "./http.ts";

const log = logger("health"), base = new Base(urls().base), STUCK_AFTER = 30, MAX_FEED_AGE = 5;
/** `faucet=<address>,sponsor=<address>`. Addresses, not keys. */
const accounts = env("HEALTH_BALANCES", "").split(",").filter(Boolean).map((x) => x.split("=") as [string, string]);
// What one new player costs each payer, measured on devnet (relayer-services.json), and the
// level below which the page says "low".
const PER_PLAYER: Record<string, number> = { sponsor: envNumber("SPONSOR_LAMPORTS_PER_PLAYER", 11_448_583), faucet: envNumber("FAUCET_LAMPORTS_PER_PLAYER", 764_475) };
const rules = { perPlayer: PER_PLAYER, floorLamports: envNumber("SOL_FLOOR", 0.01) * 1e9, lowBelowPlayers: envNumber("HEALTH_LOW_PLAYERS", 10) };
let tee: { status: string; at: number } | null = null, balances: Record<string, number> = {}, last: { at: number; answer: object } | null = null;

async function slow() {
  tee = { status: await verifyTee(urls().per).then((r) => r.status, () => "not verified"), at: Date.now() };
  for (const [name, key] of accounts) balances[name] = (await base.balance(new PublicKey(key))) / 1e9;
}
async function look() {
  const per = await Per.connect(urls().per, null);
  const [version, [clock, feed], tables] = await Promise.all([per.call("getVersion"), per.accounts([CLOCK, SOL_USD_FEED]), openTables(per)]);
  const now = decodeClock(clock!.data).unixTimestamp;
  const hands = tables.length ? await per.accounts(tables.map((t) => new TableKeys(t.id).hand)) : [];
  const stuck = hands.filter((h) => {
    const x = h && decode("Hand", h.data);
    return x && !betweenHands(x) && now >= x.deadline + STUCK_AFTER;
  }).length;
  const age = now - decodeFeed(feed!.data).publishTime;
  return {
    status: age > MAX_FEED_AGE || stuck ? "down" : "ok", per: { reachable: true, version: version.core, expected_version: version.core === PER_CORE_VERSION, attestation: tee?.status ?? "not checked yet" },
    feed_age_seconds: age, open_tables: tables.length, seats_taken: tables.flatMap((t) => t.seats).filter((s) => !isNobody(s.wallet)).length, stuck_hands: stuck, sol: balances, ...funding(balances, rules),
  };
}
serve(envNumber("HEALTH_PORT", 8789), {
  "GET /health": async () => {
    if (!last || Date.now() - last.at > 3_000) last = { at: Date.now(), answer: await look().catch((e) => (log("look_failed", { reason: reason(e) }), { status: "down", per: { reachable: false }, sol: balances, ...funding(balances, rules) })) };
    return last.answer;
  },
}, log);
const refresh = () => slow().catch((e) => log("refresh_failed", { reason: reason(e) }));
refresh();
setInterval(refresh, 10 * 60_000).unref();
onStop();
