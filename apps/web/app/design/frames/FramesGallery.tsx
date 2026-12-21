"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { buildFrames } from "@/mock/frames";
import type { LiveStatus, OnchainSource } from "@/chain/source";
import { LiveBanners } from "@/ui/live/LiveTable";
import { TableScene } from "@/ui/table/Table";
import { WinBurst } from "@/ui/table/WinBurst";
import { TableHud, TopBar } from "@/ui/table/TopBar";

/** Every client state from doc 06, for checking that each banner fits (Phase 10, at 360 px). */
const BANNERS: Record<string, Partial<LiveStatus> & { seated?: boolean; canJoin?: boolean; joining?: boolean }> = {
  none: {},
  sending: { pending: "call" },
  reconnecting: { connection: "reconnecting" },
  unreachable: { connection: "unreachable" },
  expired: { session: "expired" },
  renewing: { session: "renewing" },
  satout: { satOut: true },
  short: { satOut: true, short: true },
  busy: { busy: "leaving" },
  error: { error: "The private rollup refused the action: not your turn." },
  join: { seated: false, canJoin: true },
  joining: { seated: false, joining: true },
};
const OK: LiveStatus = { connection: "ok", session: "ok", pending: null, seat: 0, satOut: false, short: false, busy: null, error: null, offsetMs: 0, commitment: null };
/** Buttons on a design page do nothing. */
const NO_SOURCE = { renewSession: async () => {}, sitIn: async () => {} } as unknown as OnchainSource;

export function FramesGallery({ stage, banner, fx }: { stage: number | null; banner: string | null; fx?: string | null }) {
  const frames = useMemo(() => buildFrames(), []);
  const one = stage !== null ? frames.find((f) => f.id === stage) : null;

  if (one && fx && fx in FX_NET) return <FxDemo frame={one} tier={fx as keyof typeof FX_NET} />;
  const b = banner ? BANNERS[banner] : undefined;
  if (one && b) {
    const status: LiveStatus = { ...OK, ...b };
    const seated = b.seated ?? true;
    return (
      <main className="table-page is-hud" data-banner={banner}>
        <TableHud view={{ ...one.view, boardSource: "live" }} balance={70_000_000} title={`Frame ${one.id} · ${banner}`} home="/design/frames" />
        <TableScene
          view={seated ? one.view : { ...one.view, heroSeat: null, heroCards: null, heroLegal: null, seats: one.view.seats.map((s) => (s?.isHero ? null : s)) }}
          tape={one.tape}
          frozenAt={one.frozenAt}
          overlay={
            <LiveBanners
              status={status}
              source={NO_SOURCE}
              seated={seated}
              canJoin={!!b.canJoin}
              onJoin={() => {}}
              joining={b.joining ? [{ name: "login", state: "done", ms: 812 }, { name: "faucet", state: "done", ms: 2140 }, { name: "ledger", state: "running" }, { name: "session", state: "running" }, { name: "deposit", state: "running" }] : null}
            />
          }
        />
      </main>
    );
  }

  if (one) {
    return (
      <main>
        <TopBar
          view={one.view}
          balance={70_000_000}
          right={
            <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {one.id > 1 && (
                <Link className="pill" href={`/design/frames?stage=${one.id - 1}`}>
                  ←
                </Link>
              )}
              <span className="pill">
                {one.id}/13 · {one.title}
              </span>
              {one.id < frames.length && (
                <Link className="pill" href={`/design/frames?stage=${one.id + 1}`}>
                  →
                </Link>
              )}
              <Link className="pill" href="/design/frames">
                All frames
              </Link>
            </span>
          }
        />
        <TableScene view={one.view} tape={one.tape} frozenAt={one.frozenAt} />
      </main>
    );
  }

  return (
    <main className="sheet" style={{ maxWidth: 1500 }}>
      <h1>Table frames</h1>
      <p className="lede">
        Every stage of a hand, built by replaying <code>fixtures/demo-hands.json</code> through the rules. Click a frame to open it full size; use ← → to step
        through a whole hand.
      </p>
      <div className="framegrid">
        {frames.map((f) => (
          <Link key={f.id} href={`/design/frames?stage=${f.id}`} className="framecard">
            <div className="framebox">
              <TableScene view={f.view} tape={f.tape} frozenAt={f.frozenAt} contained />
            </div>
            <div className="framecap">
              <b>
                {f.id}. {f.title}
              </b>
              <span>{f.note}</span>
            </div>
          </Link>
        ))}
      </div>
    </main>
  );
}

/** The three win moments on a frame, with Replay (Phase 10): ?stage=n&fx=win|bigwin|monster. */
const FX_NET = { win: 3_000_000, bigwin: 9_000_000, monster: 24_000_000 } as const;
function FxDemo({ frame, tier }: { frame: ReturnType<typeof buildFrames>[number]; tier: keyof typeof FX_NET }) {
  const [n, setN] = useState(0);
  const hero = frame.view.heroSeat ?? 0;
  const view = {
    ...frame.view,
    id: `fx-${tier}`,
    handNumber: 1000 + n,
    stage: "foldWin" as const,
    bigBlind: 1_000_000,
    seats: frame.view.seats.map((s, i) => (s && i === hero ? { ...s, net: FX_NET[tier] } : s)),
    result: { kind: "foldWin" as const, winners: [hero], payouts: { [hero]: FX_NET[tier] }, refunds: {}, rake: 0, pot: FX_NET[tier], uncalled: null },
  };
  return (
    <main className="table-page is-hud" data-fx={tier}>
      <TableHud view={{ ...view, boardSource: "live" }} balance={70_000_000} title={`Win moment · ${tier}`} home="/design/frames" right={<button className="pill" onClick={() => setN((x) => x + 1)}>Replay</button>} />
      <TableScene view={view} tape={frame.tape} frozenAt={frame.frozenAt} />
      <WinBurst view={view} />
    </main>
  );
}
