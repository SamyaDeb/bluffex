// Addresses and seeds. Seeds come from the IDL, so they cannot drift from the program.
import { PublicKey } from "@solana/web3.js";
import idl from "../idl/market_holdem.json" with { type: "json" };
import { ascii, u64 } from "./util.ts";

const key = (s: string) => new PublicKey(s);
export const PROGRAM_ID = key(idl.address);
export const HYDRA_PROGRAM = key("eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf");
export const VRF_PROGRAM = key("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
export const SESSION_KEYS_PROGRAM = key("KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5");
export const PERMISSION_PROGRAM = key("ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1");
export const DELEGATION_PROGRAM = key("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
export const TOKEN_PROGRAM = key("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const ATA_PROGRAM = key("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
export const LOADER_PROGRAM = key("BPFLoaderUpgradeab1e11111111111111111111111");
export const MAGIC_PROGRAM = key("Magic11111111111111111111111111111111111111");
export const MAGIC_CONTEXT = key("MagicContext1111111111111111111111111111111");
export const EPHEMERAL_VAULT = key("MagicVau1t999999999999999999999999999999999");
export const SLOT_HASHES = key("SysvarS1otHashes111111111111111111111111111");
export const CLOCK = key("SysvarC1ock11111111111111111111111111111111");
export const SOL_USD_FEED = key("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");

const at = (program: PublicKey, ...seeds: Uint8Array[]) => PublicKey.findProgramAddressSync(seeds, program)[0];
const seed = (name: string) => {
  const c = idl.constants.find((x) => x.name === `${name}_SEED`);
  if (!c) throw new Error(`the IDL has no ${name}_SEED`);
  return Uint8Array.from(JSON.parse(c.value) as number[]);
};
const pda = (name: string, ...rest: Uint8Array[]) => at(PROGRAM_ID, seed(name), ...rest);

export const configKey = pda("CONFIG");
export const escrowKey = pda("ESCROW");
export const houseKey = pda("HOUSE");
/** False with the IDL of the program before the season, which is all a rollback changes. */
export const HAS_SEASON = idl.constants.some((x) => x.name === "SEASON_SEED");
export const seasonKey = at(PROGRAM_ID, ascii("season"));
export const houseVaultKey = pda("HOUSE_VAULT");
export const identityKey = at(PROGRAM_ID, ascii("identity"));
export const programDataKey = at(LOADER_PROGRAM, PROGRAM_ID.toBytes());

export const ledgerKey = (wallet: PublicKey) => pda("LEDGER", wallet.toBytes());
export const ticketKey = (wallet: PublicKey, nonce: bigint) => pda("DEPOSIT", wallet.toBytes(), u64(nonce));
export const withdrawalKey = (wallet: PublicKey, nonce: bigint) => pda("WITHDRAW", wallet.toBytes(), u64(nonce));
export const sweepKey = (nonce: bigint) => pda("SWEEP", u64(nonce));
export const ataKey = (wallet: PublicKey, mint: PublicKey) => at(ATA_PROGRAM, wallet.toBytes(), TOKEN_PROGRAM.toBytes(), mint.toBytes());
export const sessionTokenKey = (session: PublicKey, wallet: PublicKey) => at(SESSION_KEYS_PROGRAM, ascii("session_token_v2"), PROGRAM_ID.toBytes(), session.toBytes(), wallet.toBytes());
export const permissionKey = (account: PublicKey) => at(PERMISSION_PROGRAM, ascii("permission:"), account.toBytes());
export const delegationKeys = (account: PublicKey) => ({
  buffer: at(PROGRAM_ID, ascii("buffer"), account.toBytes()),
  record: at(DELEGATION_PROGRAM, ascii("delegation"), account.toBytes()),
  metadata: at(DELEGATION_PROGRAM, ascii("delegation-metadata"), account.toBytes()),
});

/** Every address of one table. */
export class TableKeys {
  readonly table: PublicKey;
  readonly hand: PublicKey;
  readonly cards: PublicKey[];
  readonly entropy: PublicKey[];
  constructor(readonly id: bigint) {
    this.table = pda("TABLE", u64(id));
    const seats = (name: string) => [0, 1, 2, 3].map((s) => pda(name, this.table.toBytes(), Uint8Array.of(s)));
    this.hand = pda("HAND", this.table.toBytes());
    this.cards = seats("CARDS");
    this.entropy = seats("ENTROPY");
  }
  crank(seedBytes: Uint8Array): PublicKey {
    return at(HYDRA_PROGRAM, ascii("crank"), this.table.toBytes(), seedBytes);
  }
}
