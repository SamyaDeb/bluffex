// Run once by the operator, before the relayer: creates the faucet, faucet-payer, sponsor
// and bot keys (mode 600, outside the repository), gives the bots their bankroll, hands
// the payers some SOL, and moves the mint authority from the deployer to the faucet key.
// Every step is skipped if it is already done. Usage: tsx setup-relayer.ts [bots=4]
import { AuthorityType, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, createSetAuthorityInstruction, unpackMint } from "@solana/spl-token";
import { Keypair, SystemProgram } from "@solana/web3.js";
import fs from "node:fs";
import { appendRun, ataKey, base, deployer, DIR, loadFile, loadOrCreate, log, mintKey, onBase, USDC } from "./lib.ts";

const BANKROLL = 500n * USDC, SOL = { "faucet-payer": 0.03, sponsor: 0.12 }, mint = mintKey(), payer = deployer.publicKey, signatures: Record<string, string> = {};
const before = await base.balance(payer), faucet = loadOrCreate("faucet");
for (let i = 1; i <= Number(process.argv[2] ?? 4); i++) {
  const dir = `${DIR}/bots/bot-${i}`, file = `${dir}/wallet.json`;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600, flag: "wx" });
  const wallet = loadFile(file).publicKey, ata = ataKey(wallet, mint);
  if (!(await base.account(ata))) signatures[`bankroll_bot_${i}`] = await onBase([createAssociatedTokenAccountIdempotentInstruction(payer, ata, wallet, mint), createMintToInstruction(mint, ata, payer, BANKROLL)]);
  log(`bot-${i}`, wallet.toBase58());
}
for (const [name, sol] of Object.entries(SOL)) {
  const to = loadOrCreate(name).publicKey;
  if ((await base.balance(to)) === 0) signatures[`sol_${name}`] = await onBase([SystemProgram.transfer({ fromPubkey: payer, toPubkey: to, lamports: sol * 1e9 })]);
  log(name, to.toBase58());
}
const authority = async () => unpackMint(mint, await base.connection.getAccountInfo(mint)).mintAuthority!;
if ((await authority()).equals(payer)) signatures.mint_authority = await onBase([createSetAuthorityInstruction(mint, payer, AuthorityType.MintTokens, faucet.publicKey)]);
const now = await authority(), spent = before - (await base.balance(payer));
log("mint authority", now.toBase58(), "is the faucet key:", now.equals(faucet.publicKey), "spent", spent / 1e9, "SOL");
if (Object.keys(signatures).length) appendRun("phase7-setup.json", "Phase 7: keys' public addresses, bankroll, payers and the mint authority.", { mint: mint.toBase58(), mint_authority: now.toBase58(), signatures, lamports_spent_by_deployer: spent });
process.exit(0);
