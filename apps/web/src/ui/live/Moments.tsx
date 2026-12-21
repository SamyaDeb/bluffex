"use client";
// Moment cards (Play the Market, Phase C): the claim toast at a live table, the practice toast,
// and the Collection on the profile. A card is cosmetic only: it never changes play or odds and
// is never sold. A card shows as minted only once it is read back from the chain.
import { useCallback, useEffect, useRef, useState } from "react";
import { MOMENTS, type MomentId } from "@/game/moments";
import { CARD_NOTE, momentArt } from "@/game/momentCard";
import { claimCard, fetchEarned, momentsConfigured, readCollection, waitForCard, type Card, type EarnedItem } from "@/chain/moments";
import { explorerAddress, explorerTx } from "@/chain/explorer";
import { keystore } from "@/chain/live";
import { usePracticeMoments } from "@/mock/practiceMoments";
import type { Keypair } from "@solana/web3.js";
import type { Account } from "@/chain/account";

const SEEN = "bluffex.momentsSeen.v1";
const seen = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(SEEN) ?? "[]");
  } catch {
    return [];
  }
};
const markSeen = (k: string) => {
  try {
    localStorage.setItem(SEEN, JSON.stringify([...new Set([...seen(), k])].slice(-200)));
  } catch {}
};
const keyOf = (wallet: string, m: EarnedItem) => `${wallet}:${m.moment}:${m.table}:${m.hand}`;

type ClaimState = { phase: "idle" } | { phase: "claiming" } | { phase: "done"; card: Card; signature: string | null } | { phase: "error"; message: string };

/** Signs, asks the service, then waits until the card can be read on chain. */
export function useClaim(wallet: Keypair | null) {
  const [state, setState] = useState<ClaimState>({ phase: "idle" });
  const claim = useCallback(
    async (item: EarnedItem) => {
      if (!wallet) return;
      setState({ phase: "claiming" });
      try {
        const r = await claimCard(wallet, item);
        const card = await waitForCard(wallet.publicKey.toBase58(), r.asset);
        if (!card) throw new Error("The card is not readable on chain yet. It will appear in your Collection when it is.");
        setState({ phase: "done", card, signature: r.signature });
      } catch (e) {
        setState({ phase: "error", message: (e as Error).message });
      }
    },
    [wallet],
  );
  return { state, claim, reset: () => setState({ phase: "idle" }) };
}

/** At a live table: offers each new moment of your own once, with Claim. */
export function MomentToast({ account }: { account: Account | null }) {
  const [item, setItem] = useState<EarnedItem | null>(null);
  const { state, claim, reset } = useClaim(account?.wallet ?? null);
  const wallet = account?.address.toBase58() ?? null;
  const busy = useRef(false);
  busy.current = !!item;

  useEffect(() => {
    if (!wallet || !momentsConfigured()) return;
    let stop = false;
    const tick = async () => {
      if (busy.current) return;
      const list = await fetchEarned(wallet).catch(() => null);
      const fresh = list?.find((m) => !m.minted && !seen().includes(keyOf(wallet, m)));
      if (!stop && fresh) setItem(fresh);
    };
    tick();
    const t = setInterval(tick, 5000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [wallet]);

  if (!item || !wallet) return null;
  const close = () => {
    markSeen(keyOf(wallet, item));
    setItem(null);
    reset();
  };
  return (
    <div className="moment-toast glass" role="status" data-testid="moment-toast" data-moment={item.moment}>
      <span className="moment-kicker">New moment · hand #{item.hand}</span>
      <b className="moment-name">{item.name}</b>
      <span className="small muted">{item.about}</span>
      {state.phase === "done" ? (
        <span className="small" data-testid="moment-minted" data-asset={state.card.asset}>
          Card minted to your wallet.{" "}
          <a href={explorerAddress(state.card.asset)} target="_blank" rel="noreferrer">
            view card
          </a>
          {state.signature && (
            <>
              {" · "}
              <a href={explorerTx(state.signature)} target="_blank" rel="noreferrer">
                tx
              </a>
            </>
          )}
        </span>
      ) : state.phase === "error" ? (
        <span className="small moment-err" role="alert" data-testid="moment-error">
          {state.message}
        </span>
      ) : null}
      <span className="moment-acts">
        {state.phase !== "done" && (
          <button className="pill pill-gold" data-testid="moment-claim" disabled={state.phase === "claiming"} onClick={() => claim(item)}>
            {state.phase === "claiming" ? "Minting…" : "Claim card"}
          </button>
        )}
        <button className="pill" data-testid="moment-close" onClick={close}>
          {state.phase === "done" ? "Done" : "Later"}
        </button>
      </span>
      <span className="moment-note">{CARD_NOTE}</span>
    </div>
  );
}

/** On the practice table: the moment, labelled as practice, with no claim. */
export function PracticeMomentToast({ moments, onClose }: { moments: MomentId[]; onClose: () => void }) {
  if (!moments.length) return null;
  return (
    <div className="moment-toast glass is-practice" role="status" data-testid="practice-moment">
      <span className="moment-kicker">Practice moment</span>
      <b className="moment-name">{moments.map((m) => MOMENTS[m].name).join(" · ")}</b>
      <span className="small muted">Practice hands are not on chain, so practice moments cannot become cards. Win the same at a live table to claim one.</span>
      <span className="moment-acts">
        <button className="pill" onClick={onClose}>
          OK
        </button>
      </span>
    </div>
  );
}

/** Profile: cards read from the chain, moments ready to claim, and practice moments. */
export function Collection() {
  const [kp, setKp] = useState<Keypair | null>(null);
  const wallet = kp?.publicKey.toBase58() ?? null;
  const [checked, setChecked] = useState(false);
  const [cards, setCards] = useState<Card[] | "loading" | "error">("loading");
  const [earned, setEarned] = useState<EarnedItem[]>([]);
  const practice = usePracticeMoments();
  const { state, claim } = useClaim(kp);

  const load = useCallback(async (w: string) => {
    setCards(await readCollection(w).catch(() => "error" as const));
    if (momentsConfigured()) setEarned(await fetchEarned(w).catch(() => []));
  }, []);
  useEffect(() => {
    // Never makes a wallet: only reads the one this browser already holds.
    (async () => {
      const k = keystore();
      const w = (await k.hasWallet()) ? await k.wallet() : null;
      setKp(w);
      setChecked(true);
      if (w) load(w.publicKey.toBase58());
      else setCards([]);
    })().catch(() => (setChecked(true), setCards("error")));
  }, [load]);
  useEffect(() => {
    if (state.phase === "done" && wallet) load(wallet);
  }, [state, wallet, load]);

  const claimable = earned.filter((m) => !m.minted);
  return (
    <section className="coll" data-testid="collection">
      <h2 className="shell-h2">Collection</h2>
      <p className="muted small">{CARD_NOTE} Read from the chain: only cards minted by the Bluffex moments operator are shown.</p>
      {!checked ? null : !wallet ? (
        <p className="muted">Play a live hand to earn your first card.</p>
      ) : cards === "loading" ? (
        <p className="muted">Reading your cards from devnet…</p>
      ) : cards === "error" ? (
        <p className="muted" role="alert">
          Devnet could not be read just now. Try again later.
        </p>
      ) : cards.length === 0 ? (
        <p className="muted" data-testid="collection-empty">
          No cards yet.
        </p>
      ) : (
        <div className="coll-grid">
          {cards.map((c) => (
            <a key={c.asset} className="coll-card glass" data-testid="collection-card" data-asset={c.asset} data-moment={c.moment} href={explorerAddress(c.asset)} target="_blank" rel="noreferrer">
              {c.moment in MOMENTS && <img className="coll-art" src={momentArt(c.moment as MomentId)} alt="" width={800} height={1000} loading="lazy" />}
              <b>{MOMENTS[c.moment as MomentId]?.name ?? c.name}</b>
              <span className="small muted">
                Table {c.table} · hand #{c.hand}
              </span>
              <span className="small">{/^-?\d+$/.test(c.points) ? `${Number(c.points) > 0 ? "+" : ""}${c.points} pts` : "cards not shown"}</span>
            </a>
          ))}
        </div>
      )}
      {claimable.length > 0 && (
        <>
          <h3 className="coll-h3">Ready to claim</h3>
          <div className="coll-grid">
            {claimable.map((m) => (
              <div key={m.moment} className="coll-card glass is-claim" data-testid="collection-claimable" data-moment={m.moment}>
                <b>{m.name}</b>
                <span className="small muted">
                  Table {m.table} · hand #{m.hand}
                </span>
                <button className="pill pill-gold" data-testid="collection-claim" disabled={state.phase === "claiming"} onClick={() => claim(m)}>
                  {state.phase === "claiming" ? "Minting…" : "Claim card"}
                </button>
              </div>
            ))}
          </div>
          {state.phase === "error" && (
            <p className="small moment-err" role="alert">
              {state.message}
            </p>
          )}
        </>
      )}
      {practice.length > 0 && (
        <>
          <h3 className="coll-h3">Practice moments · cannot be minted</h3>
          <div className="coll-grid">
            {practice.map((m) => (
              <div key={m.moment} className="coll-card is-practice" data-testid="practice-card" data-moment={m.moment}>
                <b>{MOMENTS[m.moment].name}</b>
                <span className="small muted">Practice · this device only</span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
