"use client";
// The steps of getting ready, each with its own time, as the player sees them.
export interface StepRow { name: string; state: "waiting" | "running" | "done" | "skipped" | "failed"; ms?: number }

const LABEL: Record<string, string> = {
  login: "Log in to the private rollup",
  faucet: "Get 100 test USDC",
  ledger: "Open your private balance",
  session: "Create a play session",
  "use session": "Use the new session",
  deposit: "Deposit test USDC",
  "session login": "Log in with the session",
  table: "Find a table",
  sit: "Sit down",
  deal: "First deal",
};

export function Steps({ rows }: { rows: StepRow[] }) {
  return (
    <ol className="live-steps" aria-label="Getting ready">
      {rows.map((r) => (
        <li key={r.name} className={`live-step is-${r.state}`} data-step={r.name} data-state={r.state} data-ms={r.ms === undefined ? "" : Math.round(r.ms)}>
          <span className="live-step-dot" aria-hidden>
            {r.state === "done" ? "✓" : r.state === "skipped" ? "–" : r.state === "failed" ? "!" : r.state === "running" ? "…" : "·"}
          </span>
          <span className="live-step-name">{LABEL[r.name] ?? r.name}</span>
          <span className="live-step-ms mono">{r.ms !== undefined ? `${(r.ms / 1000).toFixed(1)} s` : r.state === "skipped" ? "already done" : ""}</span>
        </li>
      ))}
    </ol>
  );
}

export function useStepRows(names: string[]) {
  return names.map((name) => ({ name, state: "waiting" as const }));
}
