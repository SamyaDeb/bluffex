// Play the Market D: moves the house table across the Cash Out layout change (doc 07, "Layout
// change and old tables"). One step per call, each recorded in evidence/devnet/cashout-migration.json:
//   tsx migrate-cashout.ts pause | close-old | new-table | unpause | check
// close-old closes the empty table named in state.json (cancelling its crank), before the
// upgrade. new-table creates a table that allows bots under the new layout, makes it the
// state.json table, and prints its id for NEXT_PUBLIC_HOUSE_TABLES and BOT_TABLE.
import { admin, appendRun, base, configKey, decode, delegated, deployer, errMsg, gameTable, isNobody, log, nextNonce, observer, onBase, saveState, state, waitFor } from "./lib.ts";

const step = process.argv[2] ?? "check", payer = deployer.publicKey;
const D = await observer(deployer), before = await base.balance(payer);
const ev: any = { step, table_before: state.table };
try {
  if (step === "pause" || step === "unpause") {
    ev.signature = await onBase([admin.setPause(payer, step === "pause")]);
    await new Promise((r) => setTimeout(r, 3000));
    ev.paused = decode("Config", (await base.account(configKey))!.data).paused;
  } else if (step === "close-old") {
    const { keys, ix } = gameTable(), t = decode("Table", (await D.account(keys.table))!.data);
    if (t.seats.some((s) => !isNobody(s.wallet))) throw new Error("the table still has a seat taken; drain it first");
    if (t.closed) ev.already_closed = true;
    else ev.signature = (await D.send([ix.close(payer, isNobody(t.crank) ? null : t.crank)])).signature;
    const after = decode("Table", (await D.account(keys.table))!.data);
    ev.closed = after.closed;
    ev.crank_after = isNobody(after.crank) ? "none" : after.crank.toBase58();
  } else if (step === "new-table") {
    state.table = nextNonce().toString();
    saveState();
    const { keys, ix } = gameTable(), sigs: Record<string, string> = {};
    if (!(await base.owner(keys.table))) sigs.create_table = await onBase([ix.create(payer, payer, true)]);
    for (let s = 0; s < 4; s++) if (!(await base.owner(keys.cards[s]))) sigs[`create_seat_${s}`] = await onBase([ix.createSeat(payer, s)]);
    for (const [n, { target, instruction }] of ix.delegateAll(payer).entries()) if (!(await delegated(target))) sigs[`delegate_${n}`] = await onBase([instruction]);
    if (!(await waitFor(() => D.account(keys.table), 30_000))) throw new Error("table not on the PER");
    const permissions = async () => decode("Table", (await D.account(keys.table))!.data).permissions;
    for (let s = 0; s < 4; s++) if (!((await permissions()) & (17 << s))) sigs[`permissions_${s}`] = (await D.send([ix.initPermissions(s)])).signature;
    const hand = (await D.account(keys.hand))!.data;
    Object.assign(ev, { table: state.table, table_address: keys.table.toBase58(), hand_bytes: hand.length, hand_decodes: !!decode("Hand", hand), permissions: await permissions(), signatures: sigs });
  }
  const c = decode("Config", (await base.account(configKey))!.data);
  ev.config_paused = c.paused;
} catch (e) {
  ev.failed = errMsg(e);
}
ev.deployer_lamports_spent = before - (await base.balance(payer));
log(JSON.stringify(ev, null, 1));
if (step !== "check") appendRun("cashout-migration.json", "Play the Market D: moving the house table across the Cash Out layout change (doc 07). Failed steps are kept.", ev);
process.exit(ev.failed ? 1 : 0);
