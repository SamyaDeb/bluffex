// Links to a public block explorer. Display only, devnet only.
//
// Base-layer transactions and accounts (withdrawals, token accounts, wallets) open on the
// Solana Explorer's devnet cluster. Accounts on the private rollup open on the same explorer
// pointed at the PER's RPC. Only public accounts (Table, Hand) are ever linked that way: the
// explorer then reads them with no login, exactly as any stranger can.
//
// Why the settlement chip links the Hand account and not the settle transaction: on
// devnet-tee, `getSignaturesForAddress` returns only the caller's own transactions (doc 08),
// and settle is sent by the table's crank. A non-member, and a seated player too, finds 0
// signatures for the Table and Hand accounts on the PER, and only their creation and
// delegation on base (probe in docs/14, Play the Market upgrade, Phase A). The Hand account's
// `last_result` holds the pot, rake, payouts and prices of the hand just settled.

const EXPLORER = "https://explorer.solana.com";

export const explorerTx = (signature: string, cluster = "devnet") => `${EXPLORER}/tx/${encodeURIComponent(signature)}?cluster=${encodeURIComponent(cluster)}`;

export const explorerAddress = (address: string, cluster = "devnet") => `${EXPLORER}/address/${encodeURIComponent(address)}?cluster=${encodeURIComponent(cluster)}`;

/** A public account on the private rollup, read by the explorer with no login. */
export const perExplorerAddress = (address: string, perRpc: string) =>
  `${EXPLORER}/address/${encodeURIComponent(address)}?cluster=custom&customUrl=${encodeURIComponent(stripToken(perRpc))}`;

/** A PER URL must never carry a login token into a link. */
function stripToken(url: string): string {
  try {
    const u = new URL(url);
    u.searchParams.delete("token");
    return u.toString().replace(/\/$/, "");
  } catch {
    return url.replace(/[?&]token=[^&]*/gi, "");
  }
}

export const shortSig = (s: string) => (s.length > 16 ? `${s.slice(0, 8)}…${s.slice(-8)}` : s);
