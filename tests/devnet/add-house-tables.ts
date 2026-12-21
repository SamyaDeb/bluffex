// More house tables for hosting: creates the given table ids (host: the admin key, rent: the
// sponsor), and the wallets, sealing keys and bankroll of the bots that serve them. Every step
// is skipped if it is already done. Usage: tsx add-house-tables.ts 31,32 6   (ids, bots in all)
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction } from "@solana/spl-token";
import { Keypair } from "@solana/web3.js";
import fs from "node:fs";
import { appendRun, ataKey, base, decode, delegated, deployer, DIR, errMsg, keypairSigner, load, loadFile, log, mintKey, observer, QUEUE, SealKey, TableInstructions, TableKeys, USDC, waitFor } from "./lib.ts";

const ids = process.argv[2].split(",").map(BigInt), bots = Number(process.argv[3]), mint = mintKey();
const sponsor = load("sponsor"), faucet = load("faucet"), host = deployer, D = await observer(host);
const send = (ix: Parameters<typeof base.send>[0], more: Keypair[] = []) => base.send(ix, [sponsor, ...more].map(keypairSigner));
const before = { sponsor: await base.balance(sponsor.publicKey), deployer: await base.balance(host.publicKey) }, ev: any = { tables: [], bots: [] };
try {
  await Promise.all(ids.map(async (id) => {
    const keys = new TableKeys(id), ix = new TableInstructions(keys, QUEUE), sigs: Record<string, string> = {};
    if (!(await base.owner(keys.table))) sigs.create_table = await send([ix.create(host.publicKey, sponsor.publicKey, true)], [host]);
    for (let s = 0; s < 4; s++) if (!(await base.owner(keys.cards[s]))) sigs[`create_seat_${s}`] = await send([ix.createSeat(sponsor.publicKey, s)]);
    for (const [n, { target, instruction }] of ix.delegateAll(sponsor.publicKey).entries()) if (!(await delegated(target))) sigs[`delegate_${n}`] = await send([instruction]);
    if (!(await waitFor(() => D.account(keys.table), 30_000))) throw new Error("table not on the PER");
    const permissions = async () => decode("Table", (await D.account(keys.table))!.data).permissions;
    for (let s = 0; s < 4; s++) if (!((await permissions()) & (17 << s))) sigs[`permissions_${s}`] = (await D.send([ix.initPermissions(s)])).signature;
    const hand = (await D.account(keys.hand))!.data;
    decode("Hand", hand);
    ev.tables.push({ id: id.toString(), address: keys.table.toBase58(), hand_bytes: hand.length, permissions: await permissions(), signatures: sigs });
  }));
  for (let i = 1; i <= bots; i++) {
    const dir = `${DIR}/bots/bot-${i}`;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const make = (name: string, bytes: () => Uint8Array) => fs.existsSync(`${dir}/${name}`) || fs.writeFileSync(`${dir}/${name}`, JSON.stringify([...bytes()]), { mode: 0o600, flag: "wx" });
    make("wallet.json", () => Keypair.generate().secretKey);
    make("seal.json", () => SealKey.generate().exportSecret());
    const wallet = loadFile(`${dir}/wallet.json`).publicKey, ata = ataKey(wallet, mint);
    const b: any = { name: `bot-${i}`, wallet: wallet.toBase58() };
    if (!(await base.account(ata))) b.bankroll = await send([createAssociatedTokenAccountIdempotentInstruction(sponsor.publicKey, ata, wallet, mint), createMintToInstruction(mint, ata, faucet.publicKey, 500n * USDC)], [faucet]);
    b.wallet_test_usdc = Number(await base.tokens(ata)) / 1e6;
    ev.bots.push(b);
  }
} catch (e) {
  ev.failed = errMsg(e);
}
ev.lamports_spent = { sponsor: before.sponsor - (await base.balance(sponsor.publicKey)), deployer: before.deployer - (await base.balance(host.publicKey)) };
appendRun("hosting.json", "House tables, bots and the hosted build. Public addresses only. Failed runs are kept.", ev);
log(JSON.stringify(ev, null, 1));
process.exit(ev.failed ? 1 : 0);
