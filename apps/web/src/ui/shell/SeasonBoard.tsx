"use client";
// The on-chain season: people ranked by net test USDC per hand, straight from the program's
// public Season account. No service in between.
import { netPerHand, SEASON_MIN_HANDS, type SeasonRow } from "@bluffex/protocol";
import { useEffect, useState } from "react";
import { readSeason, seasonLink, type SeasonView } from "@/chain/season";
import { signedUsdc } from "@/game/format";

const REFRESH_MS = 10_000;

export function SeasonBoard({ me }: { me: string | null }) {
  const [season, setSeason] = useState<SeasonView | "none" | "error" | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      readSeason().then(
        (s) => live && setSeason(s ?? "none"),
        // Keep what is on screen if one refresh fails.
        () => live && setSeason((old) => (old && old !== "none" ? old : "error")),
      );
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <section className="season" aria-label="Season" data-testid="season" data-state={season === null ? "loading" : typeof season === "string" ? season : "live"}>
      <h2 className="board-title display">SEASON</h2>
      {season === null && <p className="muted">Reading the chain…</p>}
      {season === "none" && <p className="muted">The on-chain season has not started yet.</p>}
      {season === "error" && <p className="muted">The season cannot be read right now.</p>}
      {season && typeof season === "object" && <SeasonRows season={season} me={me} />}
      <p className="muted season-rules">
        Ranked by net test USDC per hand, after {SEASON_MIN_HANDS} hands. Playing more does not help by itself, and void hands do not count. There are no prizes, and nothing stops two
        people from passing chips to each other, so read it as a scoreboard, not as proof of skill.{" "}
        <a href={seasonLink()} target="_blank" rel="noreferrer">
          See the Season account
        </a>
      </p>
    </section>
  );
}

function SeasonRows({ season, me }: { season: SeasonView; me: string | null }) {
  if (!season.rows.length) return <p className="muted">No hands counted yet. Play one and you are on the list.</p>;
  return (
    <ol className="lboard" data-testid="season-rows">
      {season.rows.map((r) => (
        <Row key={r.wallet.toBase58()} row={r} me={me} />
      ))}
    </ol>
  );
}

function Row({ row, me }: { row: SeasonRow; me: string | null }) {
  const wallet = row.wallet.toBase58(), mine = wallet === me, left = SEASON_MIN_HANDS - row.hands;
  return (
    <li className={`lrow season-row glass ${mine ? "is-me" : ""} ${row.place && row.place <= 3 ? `top${row.place}` : ""}`} data-wallet={wallet} data-hands={row.hands} data-net={row.net.toString()}>
      <span className="lrow-pos display">{row.place ?? "–"}</span>
      <b className="lrow-name mono">{mine ? "You" : `${wallet.slice(0, 4)}…${wallet.slice(-4)}`}</b>
      <span className="muted">
        {row.hands} {row.hands === 1 ? "hand" : "hands"}
      </span>
      <span className="mono lrow-wins">{row.place ? `${signedUsdc(Number(netPerHand(row)))} / hand` : `${left} more to rank`}</span>
    </li>
  );
}
