"use client";
// Offered once to a new player (doc 12 §5): shown on the first visit to the hub, then never
// again, whatever they choose. Replayable any time from Rules.
import Link from "next/link";
import { useEffect, useState } from "react";
import { markTutorial, tutorialMark } from "./script";

export function TutorialOffer() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (tutorialMark() !== null) return;
    markTutorial("offered");
    setShow(true);
  }, []);
  if (!show) return null;
  return (
    <section className="tut-offer hubcard glass" aria-label="Tutorial" data-testid="tutorial-offer">
      <b>New to Bluffex?</b>
      <span>Play one guided hand against a bot: about a minute, nothing to pay, nothing on-chain.</span>
      <div className="tut-actions">
        <Link className="nbtn nbtn-gold" href="/tutorial" data-testid="tutorial-start">
          Start the tutorial
        </Link>
        <button className="pill" onClick={() => setShow(false)}>
          No thanks
        </button>
      </div>
    </section>
  );
}
