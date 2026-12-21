// Read-only: what is live right now, and whether every chip is accounted for (G18).
// Each player reads their own ledger. Usage: tsx status.ts
import { base, books, configKey, decode, deployer, gameTable, houseKey, houseVaultKey, isNobody, ledgerKey, load, log, loadFile, DIR, observer, readTable, sleep, sum } from "./lib.ts";
import fs from "node:fs";
const D = await observer(deployer), { keys } = gameTable();
log("version", JSON.stringify(await D.call("getVersion")));
const c = decode("Config", (await base.account(configKey))!.data);
log("config", { admin: c.admin.toBase58(), bot_operator: c.botOperator.toBase58(), mint: c.mint.toBase58(), validator: c.validator.toBase58(), paused: c.paused });
const bots = fs.existsSync(`${DIR}/bots`) ? fs.readdirSync(`${DIR}/bots`).filter((b) => fs.existsSync(`${DIR}/bots/${b}/wallet.json`)) : [];
const views = await Promise.all([...["player-a", "player-b"].map(load), ...bots.map((b) => loadFile(`${DIR}/bots/${b}/wallet.json`))].map(async (k) => ({ per: await observer(k), key: ledgerKey(k.publicKey) })));
const ledgers = async () => (await Promise.all(views.map((v) => v.per.read("PlayerLedger", v.key)))).map((l) => l?.available ?? 0n);
const a = await readTable(D, keys);
await sleep(3000);
const b = await readTable(D, keys), house = (await D.read("HouseLedger", houseKey))!;
log("table", {
  id: keys.id.toString(), crank: a.table.crank.toBase58(), closed: a.table.closed, bots: a.table.botsAllowed, seated: a.table.seats.filter((s) => !isNobody(s.wallet)).length,
  hand: a.hand.handNumber.toString(), state: a.hand.state, moving: a.hand.handNumber !== b.hand.handNumber || a.hand.state !== b.hand.state,
});
log("G18 over", views.length, "ledgers", await books(D, keys, ledgers), { swept: house.swept.toString(), vault: (await base.tokens(houseVaultKey)).toString(), ledgers: sum(await ledgers()).toString() });
log("deployer lamports", await base.balance(deployer.publicKey));
process.exit(0);
