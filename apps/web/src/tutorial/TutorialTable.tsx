"use client";
// The tutorial hand (doc 12 §5, Priority 2) on the practice table: six bubbles, skippable at
// every step, by touch, mouse or keyboard (F / C / R, Tab and Enter), at 360 px and with
// reduced motion. Offline: the mock engine and a scripted price, nothing from the chain.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { PriceTape } from "@/game/priceTape";
import type { ActionKind } from "@/game/types";
import { MockEngine } from "@/mock/engine";
import { SettingsButton } from "@/ui/shell/Settings";
import { Icon } from "@/ui/primitives";
import { unlockAudio } from "@/ui/sound";
import { TableScene } from "@/ui/table/Table";
import { TableHud } from "@/ui/table/TopBar";
import { FINAL_TEXT, levelFor, markTutorial, STEPS, tutorialEngineOptions, TutorialFeed, tutorialStep, type TutorialStep } from "./script";

export function TutorialTable() {
  const [run, setRun] = useState(0); // "Play it again" starts a fresh hand
  return <TutorialRun key={run} again={() => setRun((r) => r + 1)} />;
}

function TutorialRun({ again }: { again: () => void }) {
  const router = useRouter();
  const { engine, tape, feed } = useMemo(() => {
    const tape = new PriceTape();
    return { tape, feed: new TutorialFeed(tape), engine: new MockEngine(tutorialEngineOptions(tape)) };
  }, []);
  useEffect(() => {
    feed.backfill();
    feed.start();
    engine.holdBots(true);
    engine.start();
    const unlock = () => unlockAudio();
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => {
      engine.destroy();
      feed.stop();
      window.removeEventListener("pointerdown", unlock);
    };
  }, [engine, feed]);

  const view = useSyncExternalStore(engine.subscribe, engine.getView, engine.getView);
  const [acked, setAcked] = useState(0);
  const [finished, setFinished] = useState(false);
  const [pending, setPending] = useState<ActionKind | null>(null);
  const step = tutorialStep(view, acked);

  useEffect(() => feed.setLevel(levelFor(view)), [view, feed]);
  useEffect(() => engine.holdBots(acked < 2), [acked, engine]);
  useEffect(() => {
    if (pending && view.actor !== view.heroSeat) setPending(null);
  }, [view, pending]);

  const onAct = useCallback(
    (a: ActionKind) => {
      if (step.only !== a) return;
      setPending(a);
      engine.act(a).catch(() => setPending(null));
    },
    [engine, step.only],
  );
  const skip = useCallback(() => {
    markTutorial("skipped");
    router.push("/");
  }, [router]);
  const next = () => {
    if (step.n === STEPS) {
      markTutorial("done");
      setFinished(true);
    } else setAcked((a) => a + 1);
  };

  return (
    <main className="table-page is-hud is-tutorial" data-testid="tutorial" data-step={finished ? "final" : String(step.n)} data-tut={finished ? "" : step.target ?? ""}>
      <TableHud
        view={view}
        title="Tutorial hand"
        home="/"
        fairness={<p>This is a practice hand with a scripted deal and a scripted price. Nothing is on-chain and nothing is paid.</p>}
        right={
          <>
            <button className="pill" onClick={skip} aria-label="Skip tutorial" title="Skip tutorial" data-testid="tutorial-skip-hud">
              <Icon name="close" size={16} />
              Skip
            </button>
            <SettingsButton />
          </>
        }
      />
      <TableScene
        view={view}
        tape={tape}
        pendingAction={pending}
        onAct={onAct}
        guided={{ only: finished ? null : step.only }}
        onCashOut={!finished && step.n === 6 ? (on) => engine.setCashOut(on) : undefined}
        overlay={<Bubble step={step} finished={finished} onNext={next} onSkip={skip} onAgain={again} />}
      />
    </main>
  );
}

function Bubble({ step, finished, onNext, onSkip, onAgain }: { step: TutorialStep; finished: boolean; onNext: () => void; onSkip: () => void; onAgain: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const key = finished ? "final" : step.n;
  // Each new bubble takes the focus, so a keyboard or screen-reader player lands on it.
  useEffect(() => {
    if (key !== 0) ref.current?.focus({ preventScroll: true });
  }, [key]);
  return (
    <div ref={ref} className={`tut-bubble ${finished ? "is-final" : ""}`} role="region" aria-label="Tutorial" tabIndex={-1} data-testid="tutorial-bubble">
      <p className="tut-text" aria-live="polite" aria-atomic="true">
        <span className="tut-step">{finished ? "Done" : step.n ? `Step ${step.n} of ${STEPS}` : "Tutorial"}</span>{" "}
        {finished ? FINAL_TEXT : step.text}
      </p>
      {!finished && step.hint && (
        <p className="tut-hint" aria-live="polite">
          {step.hint}
        </p>
      )}
      <div className="tut-actions">
        {finished ? (
          <>
            <Link className="nbtn nbtn-gold" href="/live" data-testid="tutorial-play">
              Play
            </Link>
            <Link className="pill" href="/play">
              Practice table
            </Link>
            <button className="pill" onClick={onAgain}>
              Play it again
            </button>
          </>
        ) : (
          <>
            {step.next && (
              <button className="nbtn nbtn-gold" onClick={onNext} data-testid="tutorial-next">
                {step.n === STEPS ? "Finish" : "Next"}
              </button>
            )}
            <button className="tut-skip" onClick={onSkip} data-testid="tutorial-skip">
              Skip tutorial
            </button>
          </>
        )}
      </div>
    </div>
  );
}
