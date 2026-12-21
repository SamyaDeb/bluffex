// POST /faucet {wallet} → 100 test USDC, once per hour per wallet, five times per hour per IP (doc 04).
// The mint authority signs only the mint instruction; another key pays. One instance only.
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, unpackMint } from "@solana/spl-token";
import { ataKey, Base, keypairSigner, NotSeenError } from "@bluffex/protocol";
import { envNumber, keyFromRef, lock, logger, onStop, startUp, stateDir, urls } from "./common.ts";
import { Refused, serve, tooMany, walletField } from "./http.ts";
import { Limits } from "./limits.ts";

const log = logger("faucet"), AMOUNT = 100_000_000n;
const base = new Base(urls().base), authority = keyFromRef("FAUCET_SIGNER_REF"), payer = keyFromRef("FAUCET_PAYER_REF");
const cap = envNumber("FAUCET_HOURLY_CAP", 60), floor = envNumber("SOL_FLOOR", 0.01) * 1e9, perIp = envNumber("LIMIT_PER_IP", 5);
lock("faucet");
const { mint } = await startUp(base, [authority, payer]);
const onChain = unpackMint(mint, await base.retry(() => base.connection.getAccountInfo(mint)));
if (!onChain.mintAuthority?.equals(authority.publicKey)) throw new Error("FAUCET_SIGNER_REF is not the mint authority");
if (await base.account(authority.publicKey)) log("warning", { text: "the mint authority holds SOL; it should hold nothing" });
const limits = new Limits(stateDir(), "faucet");
setInterval(() => limits.forget(), 60_000).unref();

serve(envNumber("FAUCET_PORT", 8787), {
  "POST /faucet": async (body, ip) => {
    const wallet = walletField(body, "wallet");
    if (wallet.equals(payer.publicKey) || wallet.equals(authority.publicKey)) throw new Refused(400, "not a player's wallet");
    if ((await base.balance(payer.publicKey)) < floor) throw new Refused(503, "the faucet is out of SOL");
    const t = limits.take("faucet", wallet.toBase58(), ip, { perWallet: 1, perIp, total: cap });
    if (!t.ok) throw tooMany(t.limit, t.retryAfter);
    const to = ataKey(wallet, mint);
    try {
      const signature = await base.send([createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, to, wallet, mint), createMintToInstruction(mint, to, authority.publicKey, AMOUNT)], [payer, authority].map(keypairSigner));
      log("minted", { wallet: wallet.toBase58(), signature });
      return { signature, amount: AMOUNT.toString() };
    } catch (e) {
      if (!(e instanceof NotSeenError)) t.undo(); // it may still land otherwise
      throw e;
    }
  },
}, log);
onStop();
