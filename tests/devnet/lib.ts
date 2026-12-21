// What the devnet runs add to the protocol package: key files, the deployer as payer, and
// the books. Cards, salts, entropy and secrets stay in memory and are never printed
// or written.
import { Keypair, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import fs from "node:fs";
import os from "node:os";
import * as P from "@bluffex/protocol";

export * from "@bluffex/protocol";

export const BASE_URL = "https://api.devnet.solana.com";
export const TEE_URL = "https://devnet-tee.magicblock.app";
export const TEE_VALIDATOR = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
export const QUEUE = new PublicKey("5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc");
export const USDC = 1_000_000n;
export const ROOT = new URL("../../", import.meta.url).pathname;

export const DIR = `${os.homedir()}/.config/solana/market-holdem/game`;
export const loadFile = (path: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path, "utf8"))));
export const load = (name: string) => loadFile(`${DIR}/${name}.json`);
/** Creates the key if it does not exist yet, for its owner's eyes only. */
export function loadOrCreate(name: string): Keypair {
  const path = `${DIR}/${name}.json`;
  if (!fs.existsSync(path)) fs.writeFileSync(path, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600, flag: "wx" });
  return load(name);
}
export const deployer = load("deployer");
// Public values only, kept outside the repository.
const statePath = `${DIR}/state.json`;
export const state: { mint?: string; table?: string; nonce: number; abandoned?: string } = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : { nonce: 1 };
export const saveState = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
export const nextNonce = () => {
  const n = state.nonce++;
  saveState();
  return BigInt(n);
};
export const mintKey = () => new PublicKey(state.mint!);
export const gameTable = () => {
  const keys = new P.TableKeys(BigInt(state.table!));
  return { keys, ix: new P.TableInstructions(keys, QUEUE) };
};

export const ms = () => Math.round(performance.now());
export const log = (...a: unknown[]) => console.log("[devnet]", ...a);
export const errMsg = (e: any): string => `${e?.name && e.name !== "Error" ? `${e.name}: ` : ""}${e?.message ?? e}`.slice(0, 260);

export const base = new P.Base(BASE_URL);
/** One identity's view of the PER; null is a client without a token. */
export const observer = (kp: Keypair | null) => P.Per.connect(TEE_URL, kp && P.keypairSigner(kp));
/** The deployer pays on base. */
export const onBase = (ixs: TransactionInstruction[], signers: Keypair[] = []) => base.send(ixs, [deployer, ...signers].map(P.keypairSigner));
export const delegated = async (k: PublicKey) => (await base.owner(k))?.equals(P.DELEGATION_PROGRAM) ?? false;

export interface Books { escrow: string; ledgers: string; stacks: string; pot: string; rake: string; unpaid_sweeps: string; abandoned: string; outside?: string; equal: boolean; reads: number }
/** Test USDC in ledgers whose throw-away keys are gone. Known only because every move of
 *  those wallets was a public deposit or withdrawal (see services.ts). */
const abandoned = () => BigInt(state.abandoned ?? "0");
/** `available` reads every ledger with its owner's key. Chips move between a ledger
 *  and a seat while we read, so a round counts only if the ledgers were the same before and
 *  after it; a book that really does not balance stays wrong in every round. */
/** `outside`: escrow held by ledgers this caller cannot read (web wallets). With
 *  it, the books balance when escrow = what is visible + outside; give the amount measured at
 *  the start of a run to check that the run itself moved nothing unaccounted. */
export async function books(D: P.Per, keys: P.TableKeys, available: () => Promise<bigint[]>, unpaidSweeps = 0n, outside = 0n): Promise<Books> {
  for (let reads = 1; ; reads++) {
    const first = await available(), [t, h, o] = await D.accounts([keys.table, keys.hand, P.houseKey]), escrow = await base.tokens(P.escrowKey), second = await available();
    const parts = {
      ledgers: P.sum(first), stacks: P.sum(P.decode("Table", t!.data).seats.map((s) => s.stack)), pot: potOf(P.decode("Hand", h!.data)),
      rake: P.decode("HouseLedger", o!.data).accrued, unpaid_sweeps: unpaidSweeps, abandoned: abandoned(),
    };
    const equal = escrow === P.sum(Object.values(parts)) + outside;
    if ((!equal || first.join() !== second.join()) && reads < 8) {
      await P.sleep(700);
      continue;
    }
    const text = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.toString()])) as Omit<Books, "escrow" | "equal" | "reads">;
    return { escrow: escrow.toString(), ...text, ...(outside ? { outside: outside.toString() } : {}), equal, reads };
  }
}
/** Chips that are in the pot and nowhere else. */
export const potOf = (h: P.Hand) => P.sum(h.committedHand);

export function appendRun(file: string, note: string, run: unknown) {
  fs.mkdirSync(`${ROOT}test-results`, { recursive: true });
  const path = `${ROOT}test-results/${file}`, all = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, "utf8")) : { note, runs: [] };
  all.runs.push(run);
  fs.writeFileSync(path, JSON.stringify(all, null, 2) + "\n");
}
