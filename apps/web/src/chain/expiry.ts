// F1 (doc 03): a session key stays a reader of the player's ledger until it is replaced or
// cleared on the chain, even after its token has ended. Log out clears it. This closes the
// other common case: the app opens, finds its stored session expired and the player not
// seated, and clears the reader with the wallet before any new session is made.
import type { PublicKey } from "@solana/web3.js";

export type ExpiryResult = "none" | "valid" | "seated" | "cleared" | "dropped";

export interface ExpiryDeps {
  /** The ledger's current reader and whether the wallet sits at a table; null if no ledger. */
  ledger(): Promise<{ session: PublicKey; seated: boolean } | null>;
  /** The session keys this browser holds for the wallet, with the time it saved for each. */
  stored(): Promise<{ key: PublicKey; validUntil: number }[]>;
  /** When the key's token on the base layer ends; 0 if there is no token. */
  tokenValidUntil(key: PublicKey): Promise<number>;
  /** set_session_viewer(zeros), signed by the wallet. */
  clear(): Promise<void>;
  /** Forget this browser's session keys. */
  drop(): Promise<void>;
  /** Seconds. */
  now(): number;
}

const isZero = (k: PublicKey) => k.toBytes().every((b) => b === 0);

/** "cleared": the expired key was the ledger's reader and is now zeros, then forgotten here.
 *  "dropped": the stored keys had all expired but none is the reader, so only this browser
 *  forgets them. "seated": left alone; the table's renew prompt handles it (doc 06).
 *  A key counts as expired only if both its token and the time saved with it have passed,
 *  so a "next" key whose token is not made yet is never touched. */
export async function retireExpiredSession(d: ExpiryDeps): Promise<ExpiryResult> {
  const stored = await d.stored();
  if (stored.length === 0) return "none";
  const now = d.now();
  const expired: PublicKey[] = [];
  for (const s of stored) {
    const until = Math.max(s.validUntil, await d.tokenValidUntil(s.key));
    if (until > now) return "valid";
    expired.push(s.key);
  }
  const ledger = await d.ledger();
  const reader = ledger && !isZero(ledger.session) ? expired.find((k) => k.equals(ledger.session)) : undefined;
  if (!reader) {
    await d.drop();
    return "dropped";
  }
  if (ledger!.seated) return "seated";
  await d.clear(); // first on the chain, so a failure leaves the key here for a retry
  await d.drop();
  return "cleared";
}
