// The claim: a wallet signs one short message, the service checks it against its own record
// of public results, and mints once. Kept apart from the server and the chain so the tests
// can drive it with a fake minter.
//
// Which key signs: the program writes each seat's `wallet` into `Hand.lastResult.players`
// (programs/market_holdem/src/instructions/play.rs, `players[n] = seat.wallet`), never the
// session key. So the claim must be signed by that wallet. A session key cannot claim.
import { ed25519 } from "@noble/curves/ed25519.js";
import { PublicKey } from "@solana/web3.js";
import { cardAttributes, cardName, claimMessage, MOMENT_IDS, MOMENTS, type Earned, type MomentId, type MomentsState } from "@/game/moments";

export interface Minted {
  asset: string;
  /** The mint transaction; null if the asset was found already on chain (a retry after a lost answer). */
  signature: string | null;
}
export interface Minter {
  /** Mints the card for this wallet and moment, or returns the one already on chain. Must be
   *  safe to call again for the same wallet and moment: the asset address is derived from them. */
  mint(wallet: string, e: Earned): Promise<Minted>;
}
export interface ClaimStore {
  state: MomentsState;
  minted: Record<string, Partial<Record<MomentId, Minted>>>;
  save(): void;
}

export class ClaimError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const b58 = (s: string) => {
  try {
    return new PublicKey(s).toBytes();
  } catch {
    return null;
  }
};
/** A signature as base58 (64 bytes) or base64. */
function sigBytes(s: string): Uint8Array | null {
  if (/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(s)) {
    try {
      const bs58 = decodeBase58(s);
      if (bs58.length === 64) return bs58;
    } catch {}
  }
  try {
    const b = Uint8Array.from(Buffer.from(s, "base64"));
    return b.length === 64 ? b : null;
  } catch {
    return null;
  }
}
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function decodeBase58(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error("not base58");
    n = n * 58n + BigInt(i);
  }
  const out: number[] = [];
  while (n > 0n) {
    out.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const c of s) {
    if (c !== "1") break;
    out.unshift(0);
  }
  return Uint8Array.from(out);
}

/** What one wallet has earned, with the message to sign for each moment not minted yet. */
export function listFor(store: ClaimStore, wallet: string) {
  const w = store.state.wallets[wallet];
  if (store.state.bots.includes(wallet)) return { wallet, bot: true, moments: [] };
  return {
    wallet,
    moments: MOMENT_IDS.flatMap((id) => {
      const e = w?.earned[id];
      if (!e) return [];
      const minted = store.minted[wallet]?.[id] ?? null;
      return [{ ...e, name: MOMENTS[id].name, about: MOMENTS[id].about, minted, message: minted ? null : claimMessage(wallet, e) }];
    }),
  };
}

/** Takes one slot of the hourly mint cap (throws when it is full); `undo` gives it back. */
export type MintGate = (wallet: string) => { undo: () => void };

export class Claims {
  private inFlight = new Map<string, Promise<Minted & { already: boolean }>>();
  constructor(private store: ClaimStore, private minter: Minter, private log: (event: string, facts?: Record<string, unknown>) => void, private gate: MintGate = () => ({ undo: () => {} })) {}

  /** Verifies, then mints once. Concurrent and repeated claims for one moment get one asset. */
  async claim(walletText: string, momentText: string, signatureText: string): Promise<Minted & { already: boolean }> {
    const wallet = b58(walletText);
    if (!wallet || !PublicKey.isOnCurve(wallet)) throw new ClaimError(400, "wallet is not a wallet address");
    const w = new PublicKey(wallet).toBase58();
    if (!MOMENT_IDS.includes(momentText as MomentId)) throw new ClaimError(400, "unknown moment");
    const moment = momentText as MomentId;
    if (this.store.state.bots.includes(w)) throw new ClaimError(403, "bots do not earn cards");
    const done = this.store.minted[w]?.[moment];
    if (done) return { ...done, already: true };
    const e = this.store.state.wallets[w]?.earned[moment];
    if (!e) throw new ClaimError(404, "this wallet has not earned that moment on a live table");
    const sig = sigBytes(signatureText);
    if (!sig) throw new ClaimError(400, "signature is not 64 bytes");
    const message = new TextEncoder().encode(claimMessage(w, e));
    let ok = false;
    try {
      ok = ed25519.verify(sig, message, wallet);
    } catch {
      ok = false;
    }
    if (!ok) throw new ClaimError(401, "the signature does not match this wallet and moment (sign the latest message)");

    const key = `${w}:${moment}`;
    const running = this.inFlight.get(key);
    if (running) return running.then((m) => ({ ...m, already: true }));
    const job = (async () => {
      // The hourly cap comes before anything changes, so a refusal leaves the moment claimable.
      const slot = this.gate(w);
      // Freeze first: a "biggest move" must not change under a mint in progress.
      const frozen = (this.store.state.frozen[w] ??= []);
      if (!frozen.includes(moment)) frozen.push(moment);
      this.store.save();
      let m: Minted;
      try {
        m = await this.minter.mint(w, e);
      } catch (err) {
        slot.undo(); // may have landed only if the minter lost the answer; a retry finds it
        throw err;
      }
      if (m.signature === null) slot.undo(); // found on chain: nothing new was minted
      (this.store.minted[w] ??= {})[moment] = m;
      this.store.save();
      this.log("minted", { wallet: w, moment, table: e.table, hand: e.hand, asset: m.asset, signature: m.signature, name: cardName(moment), attributes: cardAttributes(e) });
      return { ...m, already: false };
    })();
    this.inFlight.set(key, job);
    try {
      return await job;
    } finally {
      this.inFlight.delete(key);
    }
  }
}
