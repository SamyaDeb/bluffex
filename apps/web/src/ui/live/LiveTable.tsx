"use client";
// The on-chain table (join by link: /t/<id>). It renders only program state, through the
// same casino table as practice. Practice progress (XP, missions) is never fed from here.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { isNobody, PROGRAM_ID } from "@bluffex/protocol";
import { useTestHooks } from "@test-hooks";
import { publicPer, type Account } from "@/chain/account";
import { existingAccount, getAccount } from "@/chain/live";
import { errorText } from "@/chain/scrub";
import { OnchainSource, type LiveStatus } from "@/chain/source";
import { settings } from "@/chain/config";
import { PriceTape } from "@/game/priceTape";
import type { ActionKind, TableView } from "@/game/types";
import { cardBackOf, tableThemeOf } from "@/game/cosmetics";
import { useProgress } from "@/mock/progressStore";
import { SettingsButton } from "../shell/Settings";
import { isQuiet, setQuiet, unlockAudio } from "../sound";
import { Icon } from "../primitives";
import { TableScene } from "../table/Table";
import { TableHud } from "../table/TopBar";
import { PLAY_NOW_STARTED, PLAY_NOW_STEPS } from "./PlayNow";
import { Steps, type StepRow } from "./Steps";
import { WithdrawDialog } from "./Receipt";
import { NoHouse } from "./NoHouse";
import { MomentToast } from "./Moments";
import { SettlementChip } from "./SettlementChip";

export function LiveTable({ id, watch = false }: { id: bigint; watch?: boolean }) {
  const [source, setSource] = useState<OnchainSource | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [joining, setJoining] = useState<StepRow[] | null>(null);
  const [balance, setBalance] = useState<number | undefined>(undefined);
  const [version, setVersion] = useState(0); // bump to rebuild the source with a new identity

  useEffect(() => {
    let src: OnchainSource | null = null, cancelled = false;
    (async () => {
      // A spectator has no wallet and no login: it reads public state only.
      const acc = watch ? null : await existingAccount();
      if (acc && !acc.session) await acc.resumeSession();
      const viewer = await publicPer();
      if (cancelled) return;
      src = new OnchainSource(id, new PriceTape(), acc, viewer);
      setAccount(acc);
      setSource(src);
      await src.start();
    })().catch((e) => setFailure(errorText(e)));
    const unlock = () => unlockAudio();
    window.addEventListener("pointerdown", unlock, { once: true });
    if (watch) setQuiet(true); // spectators start with sound off
    return () => {
      cancelled = true;
      src?.destroy();
      window.removeEventListener("pointerdown", unlock);
      if (watch) setQuiet(false);
    };
  }, [id, version, watch]);

  // The private balance, read with the player's own login only.
  useEffect(() => {
    if (!account) return;
    const read = () => account.ledger().then((l) => setBalance(l ? Number(l.available) : 0), () => {});
    read();
    const t = setInterval(read, 15_000);
    return () => clearInterval(t);
  }, [account]);

  if (failure) return <TableMessage text={failure} />;
  if (!source) return <TableMessage text="Connecting to the private rollup…" />;
  if (watch) return <Watching source={source} />;
  return <Seated source={source} account={account} balance={balance} joining={joining} onJoin={async () => {
    // Join by link: get ready like Play now, then sit at the first free seat here.
    const rows: StepRow[] = [];
    const step = (name: string, state: StepRow["state"], ms?: number) => {
      const i = rows.findIndex((r) => r.name === name);
      if (i < 0) rows.push({ name, state, ms });
      else rows[i] = { name, state, ms };
      setJoining([...rows]);
    };
    try {
      const acc = await getAccount(step);
      await acc.prepare(step);
      const player = acc.player(id), { table } = await player.snapshot(), free = table.seats.findIndex((s) => isNobody(s.wallet));
      if (free < 0) throw new Error("this table is full");
      step("sit", "running");
      const t = performance.now();
      await player.sit(free);
      step("sit", "done", performance.now() - t);
      setJoining(null);
      setVersion((v) => v + 1);
    } catch (e) {
      setFailure(errorText(e));
    }
  }} />;
}

function Seated({ source, account, balance, joining, onJoin }: { source: OnchainSource; account: Account | null; balance?: number; joining: StepRow[] | null; onJoin: () => void }) {
  const view = useSyncExternalStore(source.subscribe, source.getView, source.getView);
  const status = useSyncExternalStore(source.subscribe, source.getStatus, source.getStatus);
  const prog = useProgress();
  const [firstDealMs, setFirstDealMs] = useState<number | null>(null);
  const [stepTimes, setStepTimes] = useState<string>("");
  /** The withdraw dialog; `left` is what leaving the seat just returned to the private balance. */
  const [withdrawing, setWithdrawing] = useState<{ left: bigint | null } | null>(null);

  // Play now is timed from the click to the first deal of the player's own cards.
  useEffect(() => {
    if (!view.heroCards || firstDealMs !== null) return;
    const started = Number(sessionStorage.getItem(PLAY_NOW_STARTED));
    if (started) {
      setFirstDealMs(performance.timeOrigin + performance.now() - started);
      setStepTimes(sessionStorage.getItem(PLAY_NOW_STEPS) ?? "");
      sessionStorage.removeItem(PLAY_NOW_STARTED);
    }
  }, [view.heroCards, firstDealMs]);

  useTestHooks(source, account);
  // Leaving returns the stack to the private balance. What came back is measured from the
  // player's own ledger before and after, once the table shows the seat empty.
  const leaveAndOffer = useCallback(async () => {
    const before = account ? (await account.ledger().catch(() => null))?.available ?? null : null;
    try {
      await source.leave();
    } catch {
      return;
    }
    const after = account ? (await account.ledger().catch(() => null))?.available ?? null : null;
    setWithdrawing({ left: before !== null && after !== null && after > before ? after - before : null });
  }, [account, source]);
  const onAct = useCallback((a: ActionKind) => void source.act(a).catch(() => {}), [source]);
  const onSitBack = useCallback(() => void source.sitIn().catch(() => {}), [source]);
  const onCashOut = useCallback((on: boolean) => source.setCashOut(on), [source]);
  const seated = status.seat !== null;
  const free = view.seats.some((s) => s === null);
  const fairness = useMemo(
    () => (
      <>
        <NoHouse compact />
        <p>Cards are dealt by MagicBlock VRF plus each player&apos;s private randomness, inside the private rollup, and sealed to each player&apos;s own key. Only showdown hands are revealed.</p>
        <p>Board prices are MagicBlock&apos;s SOL/USD feed, captured by the program at fixed times. The feed is trusted to its pusher.</p>
        <p className="mono small">Program {PROGRAM_ID.toBase58()}</p>
        {status.commitment && <p className="mono small">Deck commitment {status.commitment.slice(0, 16)}…</p>}
        <p>
          <Link href="/rules">What is proven and what is not</Link>
        </p>
      </>
    ),
    [status.commitment],
  );

  return (
    <main
      className="table-page is-hud"
      data-testid="live-table"
      data-hand={view.handNumber}
      data-stage={view.stage}
      data-connection={status.connection}
      data-seat={status.seat ?? ""}
      data-turn={view.heroLegal && view.actor === view.heroSeat ? "1" : "0"}
      data-session={status.session}
      data-result={view.result?.kind ?? ""}
      data-winners={view.result?.winners.join(",") ?? ""}
    >
      <TableHud
        view={view}
        balance={account ? balance : undefined}
        title={settings.houseTables.includes(BigInt(view.id)) ? `House table ${view.id}` : `Table ${shortId(view.id)}`}
        fairness={fairness}
        home="/lobby"
        right={
          <>
            {account && source.chainTable?.host.equals(account.address) && !seated && view.seats.every((x) => x === null) && !source.chainTable.closed && (
              <button className="pill" data-testid="close-table" onClick={() => void account.closeTable(source.id).then(() => location.assign("/lobby"), () => {})} aria-label="Close table" title="Close this empty table you made; its crank stops too">
                <Icon name="close" size={16} />
                <span className="pill-label">Close table</span>
              </button>
            )}
            {account && (
              <button className="pill hud-wide-only" data-testid="hud-withdraw" onClick={() => setWithdrawing({ left: null })} aria-label="Withdraw to my wallet" title="Withdraw test USDC from your private balance to your own wallet">
                <Icon name="wallet" size={16} />
                <span className="pill-label">Withdraw</span>
              </button>
            )}
            {seated && (
              <button className="pill" data-testid="leave-seat" onClick={() => void leaveAndOffer()} disabled={!!status.busy || (view.stage !== "waiting" && !!view.seats[status.seat!]?.inHand && !view.result)} aria-label="Leave seat" title="Leave between hands; your stack goes back to your private balance">
                <Icon name="exit" size={16} />
                <span className="pill-label">Leave seat</span>
              </button>
            )}
            <SettingsButton />
          </>
        }
      />
      <TableScene
        view={view}
        tape={source.tape}
        pendingAction={status.pending}
        onAct={onAct}
        onSitBack={onSitBack}
        onCashOut={onCashOut}
        peekMode={prog.peekMode}
        cardBack={cardBackOf(prog.equipped.back)}
        tableTheme={tableThemeOf(prog.equipped.theme)}
        dockAction={
          account && (
            <>
              <SettlementChip view={view} source={source} variant="dock" />
              <button className="pill mt-withdraw" data-testid="dock-withdraw" onClick={() => setWithdrawing({ left: null })}>
                <Icon name="wallet" size={16} />
                <span className="pill-label">Withdraw</span> to my wallet
              </button>
            </>
          )
        }
        overlay={
          <>
            <LiveBanners view={view} status={status} source={source} seated={seated} canJoin={!seated && free} onJoin={onJoin} joining={joining} />
            {firstDealMs !== null && (
              <span className="live-firstdeal mono" data-testid="first-deal-ms" data-ms={Math.round(firstDealMs)} data-steps={stepTimes}>
                Play now → first deal {(firstDealMs / 1000).toFixed(1)} s
              </span>
            )}
          </>
        }
      />
      {account && <MomentToast account={account} />}
      {withdrawing && account && <WithdrawDialog account={account} left={withdrawing.left} onClose={() => setWithdrawing(null)} />}
    </main>
  );
}

/** Spectator mode: the public table only. No wallet, no login, no action bar, no seat. Hole
 *  cards appear only once a player reveals them at showdown; folded and mucked hands never. */
function Watching({ source }: { source: OnchainSource }) {
  const view = useSyncExternalStore(source.subscribe, source.getView, source.getView);
  const status = useSyncExternalStore(source.subscribe, source.getStatus, source.getStatus);
  const [quiet, setQuietState] = useState(isQuiet());
  useTestHooks(source, null);
  return (
    <main
      className="table-page is-hud is-spectator"
      data-testid="live-table"
      data-spectator="1"
      data-hand={view.handNumber}
      data-stage={view.stage}
      data-connection={status.connection}
      data-result={view.result?.kind ?? ""}
      data-winners={view.result?.winners.join(",") ?? ""}
      data-shown={view.seats.flatMap((s) => (s?.revealed ? [s.seat] : [])).join(",")}
    >
      <TableHud
        view={view}
        title={`${settings.houseTables.includes(BigInt(view.id)) ? `House table ${view.id}` : `Table ${shortId(view.id)}`} · watching`}
        fairness={
          <>
            <NoHouse compact />
            <p>You are watching. You see what anyone can see: no hole cards until a player shows them at showdown. Folded hands are never shown.</p>
          </>
        }
        home="/lobby"
        right={
          <>
            <button className="pill" data-testid="spectator-sound" aria-pressed={!quiet} aria-label={quiet ? "Sound is off; turn it on" : "Sound is on; turn it off"} title={quiet ? "Sound off" : "Sound on"} onClick={() => { setQuiet(!quiet); setQuietState(!quiet); }}>
              <Icon name={quiet ? "mute" : "sound"} size={16} />
            </button>
            <Link className="pill" href={`/t/${view.id}`} data-testid="spectator-sit" aria-label="Play at this table" title="Play at this table">
              <Icon name="play" size={16} />
            </Link>
          </>
        }
      />
      <TableScene
        view={view}
        tape={source.tape}
        tableTheme="emerald"
        overlay={
          <div className="live-banners" aria-live="polite">
            <div className="live-banner is-quiet" data-testid="banner-spectator">Watching · no wallet, no login. Bots are labelled BOT. No house on the other side: players win each other&apos;s chips. test USDC · devnet</div>
            <SettlementChip view={view} source={source} />
            {status.connection === "unreachable" && <div className="live-banner is-bad" role="alert">Can&apos;t reach the private rollup. Showing the last state it sent.</div>}
            {status.connection === "reconnecting" && <div className="live-banner">Reconnecting…</div>}
          </div>
        }
      />
    </main>
  );
}

export function LiveBanners({ view, status, source, seated, canJoin, onJoin, joining }: { view?: TableView; status: LiveStatus; source: OnchainSource; seated: boolean; canJoin: boolean; onJoin: () => void; joining: StepRow[] | null }) {
  return (
    <div className="live-banners" aria-live="polite">
      {view && <SettlementChip view={view} source={source} />}
      {status.connection === "unreachable" && (
        <div className="live-banner is-bad" role="alert" data-testid="banner-unreachable">
          Can&apos;t reach the private rollup. Showing the last state it sent; actions are off until it answers again.
        </div>
      )}
      {status.connection === "reconnecting" && <div className="live-banner" data-testid="banner-reconnecting">Reconnecting… rebuilding the table from the chain.</div>}
      {status.pending && <div className="live-banner is-quiet" data-testid="banner-sending">Sending {status.pending}…</div>}
      {seated && status.session === "expired" && (
        <div className="live-banner is-bad" role="alert" data-testid="banner-session">
          Your play session has ended. <button className="nbtn nbtn-gold" onClick={() => void source.renewSession()}>Renew session</button>
        </div>
      )}
      {status.session === "renewing" && <div className="live-banner" data-testid="banner-renewing">Renewing your session…</div>}
      {seated && status.satOut && status.session === "ok" && (
        <div className="live-banner" data-testid={status.short ? "banner-short" : "banner-satout"}>
          {status.short ? `Your stack is below the minimum to be dealt in. Top up to 30 and sit in.` : "You are sitting out (missed turns). Sit in to play the next hand."}{" "}
          <button className="nbtn nbtn-gold" disabled={!!status.busy} onClick={() => void source.sitIn().catch(() => {})}>
            {status.short ? "Top up and sit in" : "Sit in"}
          </button>
        </div>
      )}
      {status.busy && <div className="live-banner is-quiet">{status.busy[0].toUpperCase() + status.busy.slice(1)}…</div>}
      {status.error && <div className="live-banner is-bad" data-testid="banner-error">{status.error}</div>}
      {canJoin && !joining && (
        <div className="live-banner">
          Watching. <button className="nbtn nbtn-gold" data-testid="join-table" onClick={onJoin}>Sit here</button>
        </div>
      )}
      {joining && (
        <div className="live-banner live-joining">
          <Steps rows={joining} />
        </div>
      )}
    </div>
  );
}

function TableMessage({ text }: { text: string }) {
  return (
    <main className="table-page live-message">
      <p>{text}</p>
      <Link href="/lobby" className="pill">Lobby</Link>
    </main>
  );
}
const shortId = (id: string) => (id.length > 8 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id);
