// Phase 10, A2 (F1 in doc 03): when the app opens with a stored session that has expired and
// the player is not seated, it clears the ledger's reader with the wallet before making a new
// session. This runs the app's own decision (apps/web/src/chain/expiry.ts) against devnet:
//   1. player-a's ledger names a fresh session key K whose token ends in about 40 s;
//      K reads the ledger (it really was a reader).
//   2. After the token ends, retireExpiredSession runs with the app's wiring.
//   3. K, with its old login and with a new one, reads 0 bytes of the ledger; the wallet,
//      the control, still reads it.
// The expired token is then closed, so its rent goes back to the payer. Nothing private is
// printed: only sizes and verdicts.
import { Keypair, PublicKey } from "@solana/web3.js";
import { retireExpiredSession } from "../../apps/web/src/chain/expiry.ts";
import * as P from "./lib.ts";

const payer = P.load("privacy-payer"), wallet = P.load("player-a"), w = wallet.publicKey;
const ev: any = { kind: "A2: expired session retired on app open", wallet: "player-a" };
const sol0 = await P.base.balance(payer.publicKey);
const W = await P.observer(wallet);
const bytes = async (per: P.Per) => (await per.account(P.ledgerKey(w)).catch(() => null))?.data.length ?? 0;

try {
  const led = (await W.read("PlayerLedger", P.ledgerKey(w)))!;
  if (!P.isNobody(led.table)) throw new Error("player-a is seated; run again after it leaves");
  const K = Keypair.generate(), validUntil = Math.floor(Date.now() / 1000) + 40;
  await P.base.send([P.session.create(w, K.publicKey, payer.publicKey, validUntil)], [payer, wallet, K].map(P.keypairSigner));
  await P.waitFor(() => W.account(P.sessionTokenKey(K.publicKey, w)), 30_000, 200);
  await W.send([P.custody.setSessionViewer(w, K.publicKey, null)]);
  await P.waitFor(async () => (await W.read("PlayerLedger", P.ledgerKey(w)))!.session.equals(K.publicKey), 20_000, 200);
  const Kold = await P.observer(K);
  ev.before = { session_key_reads_ledger_bytes: await bytes(Kold), wallet_reads_ledger_bytes: await bytes(W) };

  // the app finds the stored key while its token is still valid: left alone
  const flows = new P.WalletFlows(W, P.base, new P.RelayerClient("http://127.0.0.1:8787", "http://127.0.0.1:8788"), P.mintKey());
  let cleared = 0, dropped = 0;
  const deps = {
    ledger: async () => {
      const l = await W.read("PlayerLedger", P.ledgerKey(w));
      return l && { session: l.session, seated: !P.isNobody(l.table) };
    },
    stored: async () => [{ key: K.publicKey, validUntil }],
    tokenValidUntil: async (k: PublicKey) => {
      const t = await P.base.account(P.sessionTokenKey(k, w));
      return t ? P.decodeSessionToken(t.data).validUntil : 0;
    },
    clear: async () => (cleared++, flows.clearSession(null)),
    drop: async () => void dropped++,
    now: () => Date.now() / 1000,
  };
  ev.while_valid = await retireExpiredSession(deps);

  // after the token ends
  while (Date.now() / 1000 < validUntil + 3) await P.sleep(1000);
  ev.after_expiry = await retireExpiredSession(deps);
  ev.clear_calls = cleared;
  ev.drop_calls = dropped;
  const Knew = await P.observer(K);
  ev.after = {
    ledger_reader_is_zeros: (await W.read("PlayerLedger", P.ledgerKey(w)))!.session.equals(PublicKey.default),
    old_key_old_login_reads_ledger_bytes: await bytes(Kold),
    old_key_new_login_reads_ledger_bytes: await bytes(Knew),
    wallet_control_reads_ledger_bytes: await bytes(W),
  };
  // close the expired token: rent back to the payer
  await P.base.send([P.session.revoke(w, K.publicKey, payer.publicKey, true)], [P.keypairSigner(payer)]).then(
    () => (ev.token_closed = true),
    (e) => (ev.token_closed = `no: ${P.errMsg(e).slice(0, 80)}`),
  );
  ev.pass =
    ev.before.session_key_reads_ledger_bytes > 0 && ev.while_valid === "valid" && ev.after_expiry === "cleared" && cleared === 1 && dropped === 1 && ev.after.ledger_reader_is_zeros &&
    ev.after.old_key_old_login_reads_ledger_bytes === 0 && ev.after.old_key_new_login_reads_ledger_bytes === 0 && ev.after.wallet_control_reads_ledger_bytes > 0;
} catch (e) {
  ev.failed = P.errMsg(e);
}
ev.payer_lamports_spent = sol0 - (await P.base.balance(payer.publicKey));
console.log(JSON.stringify(ev, null, 1));
if (process.env.SAVE_EVIDENCE) P.appendRun("session-expiry.json", "Phase 10, A2: an expired session key is cleared from the ledger when the app opens and the player is not seated (doc 03, F1). Sizes and verdicts only.", ev);
process.exit(ev.pass ? 0 : 1);
