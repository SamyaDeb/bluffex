"use client";
// Ownership you can see (Play the Market, Phase A). A withdrawal ends in a receipt that the
// player can check without trusting this page: the payment's signature on the explorer, and
// the wallet's test-USDC balance read back from the chain. Nothing here is shown as done
// before this browser saw the payment confirmed (chain/withdraw.ts).
import { useCallback, useEffect, useState } from "react";
import type { Account } from "@/chain/account";
import { explorerAddress, explorerTx, shortSig } from "@/chain/explorer";
import { errorText } from "@/chain/scrub";
import { UnconfirmedError, withdrawToWallet, type WithdrawPhase, type WithdrawReceipt } from "@/chain/withdraw";
import { usdc } from "@/game/format";
import { Icon } from "../primitives";

/** "12.5" → base units; null if it is not an amount. */
export const toUnits = (s: string) => {
  const m = /^\s*(\d{1,9})(?:\.(\d{0,6}))?\s*$/.exec(s);
  return m ? BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? "").padEnd(6, "0")) : null;
};

export const DEVNET_NOTE = "test USDC · devnet · no real value";

/** The shared withdraw flow as React state. */
export function useWithdraw(account: Account | null) {
  const [phase, setPhase] = useState<WithdrawPhase | null>(null);
  const [receipt, setReceipt] = useState<WithdrawReceipt | null>(null);
  const [error, setError] = useState<{ text: string; signature?: string } | null>(null);
  const withdraw = useCallback(
    async (amount: bigint) => {
      if (!account || phase) return null;
      setError(null);
      setReceipt(null);
      try {
        const r = await withdrawToWallet(account, amount, setPhase);
        setReceipt(r);
        return r;
      } catch (e) {
        setError({ text: e instanceof UnconfirmedError ? e.message : errorText(e), signature: e instanceof UnconfirmedError ? e.signature : undefined });
        return null;
      } finally {
        setPhase(null);
      }
    },
    [account, phase],
  );
  return { withdraw, phase, receipt, error, reset: () => (setReceipt(null), setError(null)) };
}

export function WalkAwayReceipt({ receipt }: { receipt: WithdrawReceipt }) {
  return (
    <div className="receipt" data-testid="receipt" role="status">
      <p className="receipt-head">
        You walked away with <b className="mono" data-testid="receipt-amount">{usdc(Number(receipt.amount))}</b> USDC
      </p>
      <dl className="receipt-rows">
        <dt>Paid to your wallet</dt>
        <dd>
          <a className="mono" href={explorerTx(receipt.signature)} target="_blank" rel="noreferrer" data-testid="receipt-tx" data-signature={receipt.signature}>
            {shortSig(receipt.signature)} <Icon name="eye" size={12} />
          </a>{" "}
          <span className="receipt-ok">{receipt.confirmation} on Solana devnet</span>
        </dd>
        <dt>Your wallet now holds</dt>
        <dd>
          <b className="mono" data-testid="receipt-wallet-tokens" data-units={receipt.walletTokens.toString()}>{usdc(Number(receipt.walletTokens))}</b> test USDC{" "}
          <span className="muted small">{receipt.balanceMoved ? "read from the chain" : "read from the chain; the node may still be catching up"}</span>
        </dd>
        <dt>Token account</dt>
        <dd>
          <a className="mono" href={explorerAddress(receipt.tokenAccount)} target="_blank" rel="noreferrer" data-testid="receipt-account">
            {shortSig(receipt.tokenAccount)} <Icon name="eye" size={12} />
          </a>
        </dd>
      </dl>
      <p className="muted small">It is yours: the tokens sit in your own wallet, not with Bluffex. {DEVNET_NOTE}.</p>
    </div>
  );
}

export function WithdrawError({ error }: { error: { text: string; signature?: string } }) {
  return (
    <p className="live-error" role="alert" data-testid="withdraw-error">
      {error.text}
      {error.signature && (
        <a className="mono" href={explorerTx(error.signature)} target="_blank" rel="noreferrer">
          {shortSig(error.signature)}
        </a>
      )}
    </p>
  );
}

const PHASE_TEXT: Record<WithdrawPhase, string> = { sending: "Sending the withdrawal…", confirming: "Waiting for Solana to confirm the payment…", "reading balance": "Reading your wallet balance from the chain…" };

/**
 * "Withdraw to my wallet" from the table (top bar and phone dock). The private balance is read
 * with the player's own login; the amount starts at all of it. Chips at the table stay there:
 * leave the seat first to take them too.
 */
export function WithdrawDialog({ account, onClose, left }: { account: Account; onClose: () => void; left?: bigint | null }) {
  const [available, setAvailable] = useState<bigint | null>(null);
  const [typed, setTyped] = useState("");
  const [readError, setReadError] = useState<string | null>(null);
  const { withdraw, phase, receipt, error } = useWithdraw(account);
  const amount = typed.trim() === "" ? available : toUnits(typed);
  const read = useCallback(() => account.ledger().then((l) => setAvailable(l?.available ?? 0n), (e) => setReadError(errorText(e))), [account]);
  useEffect(() => {
    void read();
  }, [read]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !phase && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, phase]);
  return (
    <div className="wdlg-back" onClick={(e) => e.target === e.currentTarget && !phase && onClose()}>
      <section className="wdlg hubcard glass" role="dialog" aria-modal="true" aria-labelledby="wdlg-title" data-testid="withdraw-dialog">
        <div className="hubcard-head">
          <b className="display" id="wdlg-title">Withdraw to my wallet</b>
          <button className="pill wdlg-x" onClick={onClose} disabled={!!phase} aria-label="Close">
            <Icon name="close" size={16} />
          </button>
        </div>
        {left != null && left > 0n && !receipt && (
          <p data-testid="leave-receipt">
            You left the table with <b className="mono">{usdc(Number(left))}</b> USDC. It is back in your private balance.
          </p>
        )}
        {receipt ? (
          <WalkAwayReceipt receipt={receipt} />
        ) : (
          <>
            <p>
              Private balance <b className="mono" data-testid="dialog-available">{available === null ? "…" : usdc(Number(available))}</b> USDC{" "}
              <span className="muted small">only you can read it</span>
            </p>
            <p className="muted small">Chips at the table stay there until you leave your seat.</p>
            <label className="wdlg-amount">
              Amount <input aria-label="Amount to withdraw" data-testid="dialog-amount" placeholder={available ? `all (${usdc(Number(available))})` : "0"} value={typed} onChange={(e) => setTyped(e.target.value)} inputMode="decimal" disabled={!!phase} />
            </label>
            <button className="nbtn nbtn-gold wdlg-go" data-testid="dialog-withdraw" disabled={!!phase || !amount || !available || amount > available} onClick={() => amount && void withdraw(amount)}>
              {phase ? PHASE_TEXT[phase] : amount && available && amount <= available ? `Withdraw ${usdc(Number(amount))} USDC` : available ? "Enter an amount up to your balance" : "Nothing to withdraw"}
            </button>
          </>
        )}
        {readError && <p className="live-error">{readError}</p>}
        {error && <WithdrawError error={error} />}
        <p className="muted small">{DEVNET_NOTE}</p>
      </section>
    </div>
  );
}
