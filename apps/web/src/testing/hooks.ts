// Test hooks for the Playwright runs. This file is bundled only into a build made with
// NEXT_PUBLIC_TEST_HOOKS=1: next.config.ts points the `@test-hooks` import here for that
// build, and to `none.ts` for every other one. scripts/check-player-build.mjs fails a
// player build that contains any of it.
import { useEffect } from "react";
import { PublicKey } from "@solana/web3.js";
import { ledgerKey, toBase64 } from "@bluffex/protocol";
import type { Account } from "@/chain/account";
import type { OnchainSource } from "@/chain/source";

export const TEST_HOOKS = true;

/** The view, this player's own private bytes (to check another browser never receives
 *  them), and a read of any account with this player's login (to check it is refused). */
export function useTestHooks(source: OnchainSource, account: Account | null) {
  useEffect(() => {
    const w = window as unknown as { __bluffexTest?: object };
    w.__bluffexTest = {
      view: () => JSON.parse(JSON.stringify(source.getView())),
      wallet: () => account?.address.toBase58() ?? null,
      privateAddresses: () => (source.seat >= 0 && account ? { cards: source.keys.cards[source.seat].toBase58(), ledger: ledgerKey(account.address).toBase58() } : null),
      privateBytes: async () => {
        if (!account?.session || source.seat < 0) return null;
        const [cards, ledger] = await Promise.all([account.session.per.account(source.keys.cards[source.seat]), account.walletPer.account(ledgerKey(account.address))]);
        return { cards: cards ? toBase64(cards.data) : null, ledger: ledger ? toBase64(ledger.data) : null };
      },
      access: async (address: string) => (account?.session ? account.session.per.access(new PublicKey(address)) : "no session"),
    };
    return () => void delete w.__bluffexTest;
  }, [source, account]);
}

/** A short session length for the expiry test, set by the test in localStorage. */
export function testSessionSeconds(): number | null {
  if (typeof localStorage === "undefined") return null;
  const s = Number(localStorage.getItem("bluffex.test.sessionSeconds"));
  return s >= 90 ? s : null;
}

/** Practice table (Play the Market, Phase B check): OPEN and the latest simulated price, so a
 *  test can count crossings of OPEN on its own. Practice only: no chain, nothing private. */
export function usePracticeHooks(p0: () => number | null, price: () => number | null) {
  useEffect(() => {
    const w = window as unknown as { __bluffexTest?: object };
    w.__bluffexTest = { practice: () => ({ p0: p0(), price: price() }) };
    return () => void delete w.__bluffexTest;
  }, [p0, price]);
}
