// Holds the bot-operator key, which labels a seat as a bot (G20), and does nothing else.
// Bots ask over a local socket. It builds the `sit_bot` transaction itself, for listed
// wallets only, and signs as operator; the bot adds its own signature.
import { PublicKey, Transaction } from "@solana/web3.js";
import { asSession, Base, PROGRAM_ID, TableInstructions, TableKeys } from "@bluffex/protocol";
import fs from "node:fs";
import net from "node:net";
import { env, keyFromRef, logger, onStop, startUp, urls } from "./common.ts";

const log = logger("bot-signer"), operator = keyFromRef("BOT_OPERATOR_REF"), socket = env("BOT_SIGNER_SOCKET");
const allowed = new Set(env("BOT_WALLETS").split(",").map((k) => new PublicKey(k.trim()).toBase58()));
const config = await startUp(new Base(urls().base), [operator]);
if (!config.botOperator.equals(operator.publicKey)) throw new Error("BOT_OPERATOR_REF is not the game's bot operator");

function sign(text: string): object {
  const q = JSON.parse(text), wallet = new PublicKey(q.wallet), session = new PublicKey(q.session), seal = Uint8Array.from(Buffer.from(q.sealKey, "base64"));
  if (!allowed.has(wallet.toBase58())) throw new Error("not a bot of ours");
  if (![0, 1, 2, 3].includes(q.seat) || seal.length !== 32 || session.equals(operator.publicKey)) throw new Error("bad request");
  const ix = new TableInstructions(new TableKeys(BigInt(q.table)), config.oracleQueue).sitBot(q.seat, asSession(session, wallet), wallet, seal, operator.publicKey);
  const tx = new Transaction({ feePayer: session, recentBlockhash: String(q.blockhash) }).add(ix);
  tx.partialSign(operator);
  log("signed", { wallet: wallet.toBase58(), table: String(q.table), seat: q.seat });
  return { transaction: tx.serialize({ requireAllSignatures: false }).toString("base64"), operator: operator.publicKey.toBase58(), program: PROGRAM_ID.toBase58() };
}

fs.rmSync(socket, { force: true }); // left over from a killed process
const server = net.createServer((c) => {
  let text = "";
  c.setTimeout(5_000, () => c.destroy());
  c.on("error", () => {});
  c.on("data", (d) => {
    text += d;
    if (text.length > 2_000) return void c.destroy();
    if (!text.endsWith("\n")) return;
    let answer: object;
    try {
      answer = sign(text);
    } catch {
      answer = { error: "refused" };
    }
    c.end(JSON.stringify(answer) + "\n");
  });
});
process.umask(0o177); // only this user may connect
server.listen(socket, () => log("listening"));
onStop(() => fs.rmSync(socket, { force: true }));
