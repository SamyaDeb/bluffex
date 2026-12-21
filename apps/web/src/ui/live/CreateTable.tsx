"use client";
// Create table (G28): the sponsor pays and delegates, this browser makes the seats private,
// and the link holds only the table id.
import Link from "next/link";
import { useState } from "react";
import { randomBytes, readU64 } from "@bluffex/protocol";
import { getAccount } from "@/chain/live";
import { errorText } from "@/chain/scrub";
import { ShellPage } from "../shell/ShellNav";
import { Steps, type StepRow } from "./Steps";

export function CreateTable() {
  const [rows, setRows] = useState<StepRow[]>([]);
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    setError(null);
    const list: StepRow[] = [];
    const step = (name: string, state: StepRow["state"], ms?: number) => {
      const i = list.findIndex((r) => r.name === name);
      if (i < 0) list.push({ name, state, ms });
      else list[i] = { name, state, ms };
      setRows([...list]);
    };
    try {
      const account = await getAccount(step);
      for (let attempt = 0; ; attempt++) {
        const id = readU64(randomBytes(8), 0) >> 1n, t0 = performance.now();
        let last = t0;
        try {
          step("create table", "running");
          await account.flows.createTable(id, false, (name) => {
            step(name === "created" ? "create table" : name === "delegated" ? "move to the private rollup" : "make the seats private", "done", performance.now() - last);
            last = performance.now();
          });
          setMade(id.toString());
          break;
        } catch (e) {
          // G25: a stranger blocked one of its permission addresses. Use a new id.
          if ((e as Error).name !== "TableBlockedError" || attempt >= 2) throw e;
        }
      }
    } catch (e) {
      for (const r of list) if (r.state === "running") step(r.name, "failed");
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const url = made ? `${location.origin}/t/${made}` : "";
  return (
    <ShellPage title="CREATE TABLE" kicker="Devnet · test USDC only">
      <section className="hubcard glass live-card">
        <p className="muted">A table for up to four people, 0.5 / 1 blinds, 30 test USDC to sit. The sponsor pays its rent on devnet. Share the link; it holds only the table id.</p>
        {!made && <button className="nbtn nbtn-gold" onClick={create} disabled={busy} data-testid="create-table">{busy ? "Creating…" : "Create table"}</button>}
        {rows.length > 0 && <Steps rows={rows} />}
        {error && <p className="live-error" role="alert">{error}</p>}
        {made && (
          <div className="live-made" data-testid="table-link" data-table={made}>
            <input readOnly value={url} aria-label="Table link" onFocus={(e) => e.target.select()} />
            <button className="pill" onClick={() => navigator.clipboard?.writeText(url)}>Copy link</button>
            <Link className="nbtn nbtn-gold" href={`/t/${made}`}>Open table</Link>
          </div>
        )}
      </section>
    </ShellPage>
  );
}
