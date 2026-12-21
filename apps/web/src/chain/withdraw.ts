// The one withdraw flow (G26), shared by the wallet page, the table's top bar and the phone
// dock. It sends through `WalletFlows.withdraw` (the request is created only now and filled
// at once, then paid by the sponsor), then this browser checks the payment itself: the
// signature must be confirmed on base by its own connection, and the wallet's token balance
// is read back from the chain. Only then is there a receipt.
import { ataKey } from "@bluffex/protocol";
import { nonce, type Account } from "./account";
import { confirmOnChain } from "./confirm";

export interface WithdrawReceipt {
  /** Base units withdrawn. */
  amount: bigint;
  signature: string;
  confirmation: "confirmed" | "finalized";
  /** The wallet's test-USDC balance as read from the chain after the payment. */
  walletTokens: bigint;
  /** True once the balance read moved by the amount (a node can lag a few seconds). */
  balanceMoved: boolean;
  wallet: string;
  tokenAccount: string;
}

export type WithdrawPhase = "sending" | "confirming" | "reading balance";

export class UnconfirmedError extends Error {
  constructor(readonly signature: string, reason: string) {
    super(reason === "failed" ? "The payment transaction failed on chain." : "The payment was sent but this browser has not seen it confirmed yet. Check your wallet balance in a minute.");
  }
}

export async function withdrawToWallet(account: Account, amount: bigint, onPhase: (p: WithdrawPhase) => void = () => {}): Promise<WithdrawReceipt> {
  const before = await account.tokens();
  onPhase("sending");
  const signature = await account.flows.withdraw(amount, nonce());
  onPhase("confirming");
  const seen = await confirmOnChain(account.base.connection, signature);
  if (!seen.ok) throw new UnconfirmedError(signature, seen.reason);
  onPhase("reading balance");
  let walletTokens = await account.tokens();
  for (let i = 0; i < 10 && walletTokens - before !== amount; i++) {
    await new Promise((r) => setTimeout(r, 1_500));
    walletTokens = await account.tokens();
  }
  return {
    amount,
    signature,
    confirmation: seen.status,
    walletTokens,
    balanceMoved: walletTokens - before === amount,
    wallet: account.address.toBase58(),
    tokenAccount: ataKey(account.address, account.config.mint).toBase58(),
  };
}
