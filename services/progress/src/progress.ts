// Progress service (Phase 10, Part F). Reads only public data: each table's Table and Hand
// accounts on the PER, without logging in. Counts every settled hand once from
// `Hand.lastResult`, and serves XP, levels and a leaderboard of people.
//   GET  /leaderboard          → { players: [...] }   people only, never a bot
//   POST /player { wallet }    → one wallet's XP, level and place
//   GET  /health               → what it has counted
// Bots are told apart by the program's seat flag (`Seat.isBot`, which only the bot operator's
// co-signature sets), never by name. A wallet it cannot place is neither counted nor ranked.
// Local only: listens on 127.0.0.1 unless LISTEN_HOST says otherwise.
import { join } from "node:path";
import { decode, isNobody, openTables, Per, TableKeys } from "@bluffex/protocol";
import { env, envNumber, logger, onStop, readJson, reason, stateDir, writeFile } from "../../relayer/src/common.ts";
import { Refused, serve, walletField } from "../../relayer/src/http.ts";
import { countResult, emptyState, leaderboard, playerOf, type ProgressState } from "./rules.ts";

const log = logger("progress");
const file = join(stateDir(), "progress.json");
const state: ProgressState = { ...emptyState(), ...readJson<ProgressState>(file, emptyState()) };
const only = env("PROGRESS_TABLES", "").split(",").filter(Boolean).map((x) => BigInt(x));
const every = envNumber("PROGRESS_POLL_MS", 1500);
let per: Per | null = null, passes = 0, lastError: string | null = null;

async function pass() {
  per ??= await Per.connect(env("PER_RPC", "https://devnet-tee.magicblock.app"), null); // no signer: public data only
  const ids = only.length ? only : (await openTables(per)).map((t) => t.id);
  if (!ids.length) return;
  const keys = ids.flatMap((id) => [new TableKeys(id).table, new TableKeys(id).hand]);
  const accts = await per.accounts(keys);
  let changed = false;
  ids.forEach((id, i) => {
    const t = accts[2 * i], h = accts[2 * i + 1];
    if (!t || !h) return;
    const table = decode("Table", t.data), hand = decode("Hand", h.data), r = hand.lastResult;
    const res = countResult(
      state,
      id.toString(),
      { handNumber: r.handNumber, end: r.end, dealtIn: r.dealtIn, winners: r.winners, players: r.players.map((p) => p.toBase58()) },
      table.seats.map((s) => (isNobody(s.wallet) ? { wallet: "", isBot: false } : { wallet: s.wallet.toBase58(), isBot: s.isBot })),
    );
    if (!res) return;
    changed = true;
    // public facts only: wallets, XP, the table and hand number
    log("counted", { table: id.toString(), hand: r.handNumber.toString(), people: res.counted, bots_not_ranked: res.bots, unclassified: res.unclassified });
  });
  if (changed) writeFile(file, JSON.stringify(state));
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

serve(envNumber("PROGRESS_PORT", 8790), {
  "GET /leaderboard": async () => ({ players: leaderboard(state) }),
  "POST /player": async (body) => playerOf(state, walletField(body, "wallet").toBase58()),
  "GET /health": async () => {
    if (lastError) throw new Refused(503, "cannot read the tables now");
    return { status: "ok", passes, tables_counted: Object.keys(state.counted).length, people: leaderboard(state, Infinity).length, bots_seen: state.bots.length };
  },
}, log);
loop();
onStop();
