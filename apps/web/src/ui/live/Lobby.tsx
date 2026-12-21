"use client";
// Open tables, read from the chain with no login: seats taken, people and bots (is_bot),
// stakes. Bots are labelled everywhere.
import Link from "next/link";
import { useEffect, useState } from "react";
import { isNobody, openTables, type Table } from "@bluffex/protocol";
import { publicPer } from "@/chain/account";
import { settings } from "@/chain/config";
import { errorText } from "@/chain/scrub";
import { usdc } from "@/game/format";
import { ShellPage } from "../shell/ShellNav";
import { NoHouse } from "./NoHouse";

export function Lobby() {
  const [tables, setTables] = useState<Table[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState("");
  useEffect(() => {
    const read = () => publicPer().then(openTables).then((t) => (setTables(t), setError(null)), (e) => setError(errorText(e)));
    read();
    const t = setInterval(read, 5_000);
    return () => clearInterval(t);
  }, []);
  const house = (t: Table) => settings.houseTables.includes(t.id);
  const sorted = tables ? [...tables].sort((a, b) => Number(house(b)) - Number(house(a))) : null;
  const target = parseTableLink(link);
  return (
    <ShellPage title="LOBBY" kicker="Open tables on devnet · test USDC only">
      <NoHouse />
      <div className="live-actions">
        <Link href="/live" className="nbtn nbtn-gold">Play now</Link>
        <Link href="/create" className="nbtn">Create table</Link>
        <form className="live-join" onSubmit={(e) => (e.preventDefault(), target && (location.href = `/t/${target}`))}>
          <input aria-label="Table link or id" placeholder="Paste a table link" value={link} onChange={(e) => setLink(e.target.value)} />
          <button className="pill" disabled={!target}>Join with link</button>
        </form>
      </div>
      {error && <p className="live-error" role="alert">{error}</p>}
      <section className="hubcard glass">
        <table className="live-tables" data-testid="lobby-tables">
          <thead>
            <tr><th>Table</th><th>Seats</th><th>People</th><th>Bots</th><th>Stakes</th><th /></tr>
          </thead>
          <tbody>
            {sorted === null && <tr><td colSpan={6} className="muted">Reading tables…</td></tr>}
            {sorted?.length === 0 && <tr><td colSpan={6} className="muted">No open tables.</td></tr>}
            {sorted?.map((t) => {
              const taken = t.seats.filter((s) => !isNobody(s.wallet)), bots = taken.filter((s) => s.isBot).length;
              return (
                <tr key={t.id.toString()} data-table={t.id.toString()}>
                  <td>{house(t) ? <b>House table {t.id.toString()}</b> : <span className="mono">{t.id.toString().slice(0, 10)}</span>}{house(t) && <span className="muted small"> · 2 house bots join when a person sits</span>}</td>
                  <td className="mono">{taken.length} / 4</td>
                  <td className="mono">{taken.length - bots}</td>
                  <td>{bots ? <span className="live-bot">{bots} BOT</span> : <span className="muted">none</span>}</td>
                  <td className="mono">{usdc(Number(t.limits.smallBlind))} / {usdc(Number(t.limits.bigBlind))} · buy-in {usdc(Number(t.limits.stack))}</td>
                  <td className="live-row-actions">
                    {taken.length < 4 && <Link className="pill" href={`/t/${t.id}`}>Join</Link>}
                    <Link className="pill" href={`/t/${t.id}?watch=1`} data-testid="watch-table">Watch</Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </ShellPage>
  );
}

/** A link holds only the table id: /t/<id>. */
export function parseTableLink(s: string): string | null {
  const m = /(?:\/t\/)?(\d{1,20})\s*$/.exec(s.trim());
  return m && BigInt(m[1]) < 2n ** 64n ? m[1] : null;
}
