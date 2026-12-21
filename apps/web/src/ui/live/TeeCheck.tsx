"use client";
// The TEE check library is large, so it loads only when the player asks for a check. It
// says "verified" only after Intel's signature over a fresh challenge has checked out.
import { useState } from "react";
import { settings } from "@/chain/config";
import { errorText } from "@/chain/scrub";

export function TeeCheck() {
  const [state, setState] = useState<{ kind: "idle" | "checking" | "verified" | "failed"; text?: string }>({ kind: "idle" });
  const check = async () => {
    setState({ kind: "checking" });
    try {
      const { verifyTee } = await import("@bluffex/protocol");
      const r = await verifyTee(settings.perRpc);
      setState({ kind: "verified", text: r.status });
    } catch (e) {
      setState({ kind: "failed", text: errorText(e) });
    }
  };
  return (
    <div className="live-tee" data-testid="tee-check" data-state={state.kind}>
      <button className="pill" onClick={check} disabled={state.kind === "checking"}>{state.kind === "checking" ? "Checking…" : "Check the TEE now"}</button>{" "}
      {state.kind === "verified" && <span className="up">Verified: a genuine Intel TDX machine answered a fresh challenge (TCB status {state.text}).</span>}
      {state.kind === "failed" && <span className="down">Not verified from this browser: {state.text}</span>}
    </div>
  );
}
