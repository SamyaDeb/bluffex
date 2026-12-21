// Moves devnet to the program with the on-chain season (doc 07, "Season"). One step per call,
// each recorded in evidence/devnet/season-migration.json:
//   tsx season.ts pause | create | cranks | unpause | check
// Order: pause (waits for every hand to end), then the program upgrade by hand, then create,
// cranks, unpause, check. A crank carries the account list it was made with, so every table's
// crank must be replaced after the upgrade; `cranks` also works for a rollback, with the old IDL.
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import {
  admin, appendRun, base, betweenHands, configKey, decode, delegated, deployer, errMsg, HAS_SEASON, isNobody, log, observer, onBase, openTables, programDataKey, PROGRAM_ID, QUEUE, rankSeason, readTable, ROOT, seasonKey, sleep, TableInstructions, TableKeys, waitFor,
} from "./lib.ts";

const step = process.argv[2] ?? "check", payer = deployer.publicKey;
const D = await observer(deployer), anon = await observer(null), before = await base.balance(payer);
const ev: any = { step, program_id: PROGRAM_ID.toBase58(), client_has_season: HAS_SEASON };
const paused = async () => decode("Config", (await base.account(configKey))!.data).paused;
const tables = async () => (await openTables(D)).map((t) => new TableKeys(t.id));
const contains = (data: Uint8Array, key: Uint8Array) => Buffer.from(data).includes(Buffer.from(key));
try {
  if (step === "pause" || step === "unpause") {
    if ((await paused()) !== (step === "pause")) ev.signature = await onBase([admin.setPause(payer, step === "pause")]);
    if (step === "pause") {
      ev.hands_ended = {};
      for (const keys of await tables()) {
        const quiet = await waitFor(async () => betweenHands((await readTable(D, keys)).hand), 240_000, 1_000);
        ev.hands_ended[keys.id.toString()] = !!quiet;
        if (!quiet) throw new Error(`table ${keys.id} is still in a hand`);
      }
    }
  } else if (step === "create") {
    if (!(await base.owner(seasonKey))) ev.init = await onBase([admin.initSeason(payer)]);
    if (!(await delegated(seasonKey))) ev.delegate = await onBase([admin.delegateSeason(payer)]);
    const a = await waitFor(() => anon.account(seasonKey), 60_000);
    if (!a) throw new Error("the season is not on the PER");
    Object.assign(ev, { season: seasonKey.toBase58(), bytes: a.data.length, readable_without_login: true, people: rankSeason(decode("Season", a.data)).length });
  } else if (step === "cranks") {
    ev.tables = {};
    for (const keys of await tables()) {
      const ix = new TableInstructions(keys, QUEUE), t = (await readTable(D, keys)).table, old = isNobody(t.crank) ? null : t.crank;
      const r: any = (ev.tables[keys.id.toString()] = { old: old?.toBase58() ?? null });
      if (!old) continue; // whoever needs one next makes it, with the current account list
      r.signature = (await D.send([ix.schedule(payer, randomBytes(32), old)])).signature;
      const now = (await readTable(D, keys)).table.crank;
      r.new = now.toBase58();
      r.lists_the_season = contains((await D.account(now))!.data, seasonKey.toBytes());
      if (r.lists_the_season !== HAS_SEASON) throw new Error(`table ${keys.id} has a crank with the wrong account list`);
    }
  }
  const so = fs.readFileSync(`${ROOT}target/deploy/market_holdem.so`), chain = (await base.account(programDataKey))!.data.subarray(45);
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  ev.program = { local_bytes: so.length, local_sha256: sha(so), onchain_capacity: chain.length, onchain_equals_local: chain.length >= so.length && sha(chain.subarray(0, so.length)) === sha(so) && chain.subarray(so.length).every((b) => b === 0) };
  ev.config_paused = await paused();
  ev.cranks = {};
  for (const keys of await tables()) {
    const t = (await readTable(D, keys)).table, c = isNobody(t.crank) ? null : await D.account(t.crank);
    ev.cranks[keys.id.toString()] = c ? { lists_the_season: contains(c.data, seasonKey.toBytes()) } : "none";
    await sleep(50);
  }
} catch (e) {
  ev.failed = errMsg(e);
}
ev.deployer_lamports_spent = before - (await base.balance(payer));
log(JSON.stringify(ev, null, 1));
if (step !== "check") appendRun("season-migration.json", "Play the Market E: moving devnet to the program with the on-chain season (doc 07). Failed steps are kept.", ev);
process.exit(ev.failed ? 1 : 0);
