// Bundled for a real browser by hand (see the README): a throw-away key logs in to the
// TEE, checks the attestation, reads public accounts and gets updates over WebSocket.
import { Keypair } from "@solana/web3.js";
import * as P from "../src/index.ts";

const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
async function run(url: string, tableId: string, vectors: any) {
  const out: Record<string, unknown> = { node: typeof (globalThis as any).process, globalBuffer: typeof (globalThis as any).Buffer };
  out.sealed = vectors.sealed.every((v: any) => {
    const cards = P.decode("HoleCards", hex(v.hole_cards)), opened = P.SealKey.fromSecret(hex(v.secret)).open(cards.table, cards, hex(v.open));
    return String(opened?.cards) === String(v.cards);
  });
  const wallet = Keypair.generate(), per = await P.Per.connect(url, P.keypairSigner(wallet)), keys = new P.TableKeys(BigInt(tableId));
  out.login = per.tokenExpiresAt! > Date.now();
  out.attestation = (await P.verifyTee(url)).status;
  const { table, hand } = await P.readTable(per, keys);
  out.table = { id: table.id.toString(), state: P.STATE_NAMES[hand.state] };
  out.cardsOfSeat0 = await per.access(keys.cards[0]);
  out.websocket = await new Promise((ok) => {
    const stop = per.watch(P.SOL_USD_FEED, (d) => (stop(), ok(P.decodeFeed(d).price > 0n)));
    setTimeout(() => ok("no update in 10 s"), 10_000);
  });
  const tx = P.sponsoredInstructions({ kind: "ledger", wallet: wallet.publicKey, session: wallet.publicKey }, Keypair.generate().publicKey, keys.table);
  out.instruction = P.instructionName(tx[0]);
  return out;
}
(globalThis as any).bluffexBrowserTest = run;
