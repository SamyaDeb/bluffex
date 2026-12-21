// G28: a host with no SOL creates a table through the sponsor, then makes it private on the
// PER, and closes it again. Measures what it costs the sponsor. Uses the relayer already
// running on this machine (FAUCET_URL / SPONSOR_URL, default the README's ports).
// Evidence: evidence/devnet/relayer-services.json
import { Keypair } from "@solana/web3.js";
import { appendRun, base, errMsg, keypairSigner, load, loadOrCreate, log, mintKey, observer, randomBytes, readU64, RelayerClient, TableInstructions, TableKeys, WalletFlows, QUEUE, isNobody } from "./lib.ts";

const client = new RelayerClient(process.env.FAUCET_URL ?? "http://127.0.0.1:8787", process.env.SPONSOR_URL ?? "http://127.0.0.1:8788");
const sponsor = load("sponsor").publicKey, host = loadOrCreate("table-host"); // holds no SOL and no tokens
const ev: any = { kind: "table (G28)", host: host.publicKey.toBase58() };
try {
  const per = await observer(host), flows = new WalletFlows(per, base, client, mintKey());
  const before = await base.balance(sponsor), started = Date.now(), steps: Record<string, number> = {};
  let id = readU64(randomBytes(8), 0) >> 1n, tries = 0;
  for (;;) {
    try {
      await flows.createTable(id, true, (s) => (steps[s] = Date.now() - started));
      break;
    } catch (e) {
      if ((e as Error).name !== "TableBlockedError" || ++tries > 2) throw e;
      id = readU64(randomBytes(8), 0) >> 1n;
    }
  }
  await new Promise((r) => setTimeout(r, 2000));
  const after = await base.balance(sponsor), keys = new TableKeys(id);
  const t = (await per.read("Table", keys.table))!;
  ev.table = { id: id.toString(), address: keys.table.toBase58(), permissions: t.permissions, bots_allowed: t.botsAllowed, host_is_wallet: t.host.equals(host.publicKey) };
  ev.lamports = before - after;
  ev.milliseconds = steps;
  ev.host_sol = await base.balance(host.publicKey);
  ev.second_request_same_wallet = await client.sponsored({ kind: "table", wallet: host.publicKey, id: id + 1n, botsAllowed: true }).then(() => "ACCEPTED", (e) => errMsg(e));
  ev.delegate_unknown_table = await client.delegateTable(host.publicKey, id + 99n).then(() => "ACCEPTED", (e) => errMsg(e));
  ev.delegate_as_other_wallet = await client.delegateTable(Keypair.generate().publicKey, id).then(() => "ACCEPTED", (e) => errMsg(e));
  // Nobody sat, so the crank backup never gave it a crank; close it so nothing is left running.
  const ix = new TableInstructions(keys, QUEUE);
  await per.send([ix.close(host.publicKey, isNobody(t.crank) ? null : t.crank)], [keypairSigner(host)]);
  ev.closed = (await per.read("Table", keys.table))!.closed;
  ev.pass = t.permissions === 0xff && ev.host_sol === 0 && ev.closed && [ev.second_request_same_wallet, ev.delegate_unknown_table, ev.delegate_as_other_wallet].every((x) => !String(x).includes("ACCEPTED"));
} catch (e) {
  ev.failed = errMsg(e);
}
appendRun("relayer-services.json", "", ev);
log(JSON.stringify(ev, null, 1));
process.exit(ev.pass ? 0 : 1);
