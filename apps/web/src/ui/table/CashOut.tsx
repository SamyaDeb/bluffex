// The Cash Out switch (doc 02, "Cash Out"), on the hero's own panel and phone dock only. It sends
// nothing by itself: the choice rides inside the commitment that every flop and turn action
// carries, so turning it on or off makes no request and no one else can see it.
import { useId } from "react";
import { canCashOut, cashOutLabel } from "@/game/cashout";
import type { TableView } from "@/game/types";
import { play } from "../sound";

export function CashOutSwitch({ view, onCashOut, variant = "panel" }: { view: TableView; onCashOut?: (on: boolean) => void; variant?: "panel" | "dock" }) {
  const hint = useId();
  const c = view.heroCashOut;
  if (!onCashOut || !canCashOut(c)) return null;
  const label = cashOutLabel(c);
  return (
    <div className={`cashout cashout-${variant} ${c.armed ? "is-on" : ""}`} data-testid="cashout">
      <button
        type="button"
        role="switch"
        aria-checked={c.armed}
        aria-describedby={hint}
        className="cashout-switch"
        data-testid="cashout-toggle"
        onClick={() => {
          play("click");
          onCashOut(!c.armed);
        }}
      >
        <span className="cashout-knob" aria-hidden />
        <b>Cash out</b>
        <span className="cashout-title mono">{label.title}</span>
      </button>
      <span id={hint} className="cashout-hint">
        {label.hint}
      </span>
    </div>
  );
}
