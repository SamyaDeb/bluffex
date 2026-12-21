"use client";
// Wallet (B5): private balance, test USDC in the wallet, faucet, deposit, withdraw (G26) and
// the player's own hand history, read with their own login only.
import { useCallback, useEffect, useState } from "react";
import { isNobody, type PlayerLedger } from "@bluffex/protocol";
import { nonce, type Account } from "@/chain/account";
import { getAccount, keystore } from "@/chain/live";
import { errorText } from "@/chain/scrub";
import { signedUsdc, usdc } from "@/game/format";
import { ShellPage } from "../shell/ShellNav";
import { DEVNET_NOTE, toUnits, useWithdraw, WalkAwayReceipt, WithdrawError } from "./Receipt";


export function WalletPage() {
  const [account, setAccount] = useState<Account | null>(null);
  const [ledger, setLedger] = useState<PlayerLedger | null | undefined>(undefined);
  const [tokens, setTokens] = useState<bigint | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [amount, setAmount] = useState("");
  const out = useWithdraw(account);

  const read = useCallback(async (a: Account) => {
    const [l, t] = await Promise.all([a.ledger(), a.tokens()]);
    setLedger(l);
    setTokens(t);
  }, []);
  useEffect(() => {
    getAccount().then((a) => (setAccount(a), read(a)), (e) => setMsg({ text: errorText(e), bad: true }));
  }, [read]);

  const run = (name: string, f: (a: Account) => Promise<string | void>) => async () => {
    if (!account) return;
    setBusy(name);
    setMsg(null);
    try {
      const was = await account.tokens();
      const done = await f(account);
      setMsg({ text: done || "Done." });
      // A node can lag the payment by a few seconds: read again until the balance moves.
      for (let i = 0; i < 10; i++) {
        await read(account);
        if ((await account.tokens()) !== was) break;
        await new Promise((r) => setTimeout(r, 1_500));
      }
    } catch (e) {
      setMsg({ text: errorText(e), bad: true });
    } finally {
      setBusy(null);
    }
  };
  const seated = !!ledger && !isNobody(ledger.table);
  // F1: the old key stops being a reader on the chain before this browser forgets it.
  const logout = async () => {
    if (!account) return;
    setBusy("logging out");
    setMsg(null);
    try {
      await account.endSession();
      setMsg({ text: "Logged out. The old play key can no longer read anything." });
      await read(account);
    } catch (e) {
      setMsg({ text: errorText(e), bad: true });
    } finally {
      setBusy(null);
    }
  };
  const units = toUnits(amount);
  const saveKey = async () => {
    const blob = new Blob([await keystore().exportWallet()], { type: "application/json" }), a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "bluffex-devnet-wallet.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1_000);
  };
  const history = ledger ? [...ledger.history.slice(ledger.historyNext), ...ledger.history.slice(0, ledger.historyNext)].filter((r) => r.handNumber > 0n).reverse() : [];

  return (
    <ShellPage title="WALLET" kicker="Devnet · test USDC only · no real value">
      <div className="live-wallet">
        <section className="hubcard glass">
          <div className="hubcard-head"><b className="display">This browser&apos;s wallet</b></div>
          <p className="mono small" data-testid="wallet-address">{account?.address.toBase58() ?? "…"}</p>
          <p className="muted small">It lives only in this browser. Save the key to keep it; anyone with the file controls the wallet.</p>
          <button className="pill" onClick={saveKey} disabled={!account}>Save my key</button>
        </section>
        <section className="hubcard glass">
          <div className="hubcard-head"><b className="display">Session</b></div>
          <p className="muted small">Log out ends this browser&apos;s play key on the private rollup, so it can no longer read your cards or balance. Your wallet and balance stay; Play now makes a new key.</p>
          {seated && <p className="muted small">Leave your seat first: a seat with no key cannot play.</p>}
          <button className="pill" data-testid="logout" disabled={!!busy || !ledger || seated} onClick={logout}>Log out</button>
        </section>
        <section className="hubcard glass">
          <div className="hubcard-head"><b className="display">Balances</b></div>
          <p>Private balance <b className="mono" data-testid="private-balance">{ledger === undefined ? "…" : ledger ? usdc(Number(ledger.available)) : "not opened"}</b> <span className="muted small">only you can read it, but it can be guessed (see Rules)</span></p>
          <p>In your wallet <b className="mono" data-testid="wallet-tokens">{tokens === null ? "…" : usdc(Number(tokens))}</b> <span className="muted small">test USDC, public on Solana</span></p>
          {ledger && !isNobody(ledger.table) && <p className="muted small">30 more are at a table while you are seated.</p>}
          <div className="live-actions">
            <button className="pill" disabled={!!busy} onClick={run("faucet", async (a) => (await a.relayer.faucet(a.address), "100 test USDC arrived in your wallet."))}>Get test USDC</button>
            <input aria-label="Amount" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
            <button className="pill" disabled={!!busy || !units || !tokens || units > tokens} onClick={run("deposit", async (a) => {
              await a.flows.openLedger((await a.ledger())?.session ?? a.address); // ledger first, then deposit (G25)
              await a.flows.deposit(units!, nonce());
              return "Deposited to your private balance.";
            })}>Deposit</button>
            <button className="pill" data-testid="withdraw" disabled={!!busy || !!out.phase || !units || !ledger || units > ledger.available} onClick={async () => {
              // G26 through the shared flow: shown as done only once this browser saw the payment confirmed.
              if (!account || !units) return;
              setMsg(null);
              setBusy("withdraw");
              try {
                const r = await out.withdraw(units);
                if (r) setMsg({ text: `Withdrawn. Paid in ${r.signature.slice(0, 8)}…` });
                await read(account);
              } finally {
                setBusy(null);
              }
            }}>Withdraw to my wallet</button>
          </div>
          {busy && <p className="muted" data-testid="wallet-busy">{busy}…</p>}
          {msg && <p className={msg.bad ? "live-error" : "live-note"} role="status" data-testid="wallet-msg">{msg.text}</p>}
          {out.receipt && <WalkAwayReceipt receipt={out.receipt} />}
          {out.error && <WithdrawError error={out.error} />}
          <p className="muted small">Deposits and withdrawals are token transfers on Solana devnet, so they are public. Play inside the private rollup is not. {DEVNET_NOTE}.</p>
        </section>
        <section className="hubcard glass">
          <div className="hubcard-head"><b className="display">Your hands</b><span className="muted small">last 20, from your private ledger</span></div>
          {history.length === 0 ? <p className="muted">No hands yet.</p> : (
            <table className="live-tables">
              <thead><tr><th>Table</th><th>Hand</th><th>Result</th></tr></thead>
              <tbody>
                {history.map((r) => (
                  <tr key={`${r.table.toBase58()}-${r.handNumber}`}>
                    <td className="mono">{r.table.toBase58().slice(0, 6)}…</td>
                    <td className="mono">#{r.handNumber.toString()}</td>
                    <td className={`mono ${r.net > 0n ? "up" : r.net < 0n ? "down" : ""}`}>{signedUsdc(Number(r.net))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
    </ShellPage>
  );
}
