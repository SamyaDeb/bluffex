"use client";
// Play now (B3): burner wallet, test USDC, private balance, deposit, session, a seat at a
// house table, and the first deal on the table page. Each step is timed for the player.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { hasRoom, houseTableWithRoom } from "@/chain/account";
import { forgetAccount, getAccount, keystore, teeCheck } from "@/chain/live";
import { errorText } from "@/chain/scrub";
import { settingsProblem } from "@/chain/config";
import { isNobody } from "@bluffex/protocol";
import { ShellPage } from "../shell/ShellNav";
import { Steps, type StepRow } from "./Steps";

const NAMES = ["login", "faucet", "ledger", "session", "deposit", "session login", "table", "sit", "TEE check"];
/** Kept for the table page, which times the first deal from the same click. */
export const PLAY_NOW_STARTED = "bluffex.playNowStartedAt";
/** Each step's time, kept for the table page's first-deal line (public facts only). */
export const PLAY_NOW_STEPS = "bluffex.playNowSteps";

export function PlayNow() {
  const router = useRouter();
  const [rows, setRows] = useState<StepRow[]>(NAMES.map((name) => ({ name, state: "waiting" })));
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [replaced, setReplaced] = useState(false);
  const [tee, setTee] = useState<"verified" | "failed" | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    sessionStorage.removeItem(PLAY_NOW_STEPS);
    if (!sessionStorage.getItem(PLAY_NOW_STARTED)) sessionStorage.setItem(PLAY_NOW_STARTED, String(performance.timeOrigin + performance.now()));
    const times: Record<string, number | null> = {};
    const step = (name: string, state: StepRow["state"], ms?: number) => {
      if (state === "done" || state === "skipped") times[name] = ms === undefined ? null : Math.round(ms);
      sessionStorage.setItem(PLAY_NOW_STEPS, JSON.stringify(times));
      setRows((r) => (r.some((x) => x.name === name) ? r.map((x) => (x.name === name ? { ...x, state, ms } : x)) : [...r, { name, state, ms }]));
    };
    const timed = async <T,>(name: string, f: () => Promise<T>) => {
      const t = performance.now();
      step(name, "running");
      const v = await f();
      step(name, "done", performance.now() - t);
      return v;
    };
    (async () => {
      const problem = settingsProblem();
      if (problem) throw new Error(problem);
      // The TEE check started on the landing page (or now). It never holds up play.
      step("TEE check", "running");
      void teeCheck().then((r) => {
        setTee(r.kind === "verified" ? "verified" : "failed");
        step("TEE check", r.kind === "verified" ? "done" : "failed");
      });
      // Nothing is spent if every house table is already full, unless this wallet already
      // has a private account (it may be seated, or hold a balance).
      const [room, first] = await Promise.all([houseTableWithRoom(), getAccount(step)]);
      if (room === null && !(await first.ledger())) {
        step("table", "failed");
        return setFull(true);
      }
      for (let attempt = 0; ; attempt++) {
        const account = await getAccount(step);
        try {
          await account.prepare(step);
          break;
        } catch (e) {
          // G25: someone blocked this wallet's private account. Its funds are safe; use a new wallet.
          if (!/blocked/.test(String((e as Error).message)) || attempt > 0) throw e;
          setNote("Someone blocked this new wallet's private account, so we are making you another wallet. Nothing was lost.");
          await keystore().replaceWallet();
          forgetAccount();
          setReplaced(true);
        }
      }
      const account = await getAccount();
      const ledger = (await account.ledger())!;
      if (!isNobody(ledger.table)) {
        // Already seated somewhere: go back to that table.
        const { findTableId } = await import("@/chain/account");
        const id = await findTableId(ledger.table);
        if (id !== null) return router.replace(`/t/${id}`);
      }
      // The table was looked up while the account got ready; look again only if it filled up.
      const id = await timed("table", async () => (room !== null && (await hasRoom(room)) ? room : houseTableWithRoom()));
      if (id === null) {
        step("table", "failed");
        return setFull(true);
      }
      await timed("sit", async () => {
        const player = account.player(id);
        for (let i = 0; i < 4; i++) {
          const { table } = await player.snapshot();
          const free = table.seats.findIndex((s) => isNobody(s.wallet));
          if (free < 0) throw new Error("the table filled up; try again");
          try {
            return await player.sit(free);
          } catch (e) {
            if (!/SeatTaken|taken/i.test(String((e as Error).name ?? e))) throw e;
          }
        }
      });
      router.replace(`/t/${id}`);
    })().catch((e) => {
      setRows((r) => r.map((x) => (x.state === "running" ? { ...x, state: "failed" } : x)));
      setError(errorText(e));
    });
  }, [router]);

  return (
    <ShellPage title="PLAY NOW" kicker="Devnet · test USDC only · no real value">
      <section className="hubcard glass live-card">
        <p className="muted">A wallet is made for you in this browser. It holds no SOL: a sponsor pays the network fees on devnet. Your cards and balance stay private on MagicBlock&apos;s private rollup.</p>
        <Steps rows={rows} />
        {note && <p className="live-note" data-testid="burner-replaced" data-done={replaced ? "1" : "0"}>{note}</p>}
        <p className="muted small" data-testid="tee-status" data-state={tee ?? "checking"}>
          {tee === "verified" ? "TEE check: verified. A genuine Intel TDX machine answered a fresh challenge." : tee === "failed" ? "TEE check: not verified from this browser. You can still play; see Rules." : "TEE check: running…"}
        </p>
        {error && (
          <p className="live-error" role="alert">
            {error} <button className="pill" onClick={() => location.reload()}>Try again</button>
          </p>
        )}
        {full && (
          <p className="live-error" role="alert" data-testid="house-full">
            Every house table is full right now. <Link href="/create" className="nbtn nbtn-gold">Create table</Link>
          </p>
        )}
      </section>
    </ShellPage>
  );
}
