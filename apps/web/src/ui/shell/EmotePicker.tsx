"use client";
// Quick emotes. Fixed set only: no free text, so nothing to moderate.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../primitives";

export const EMOTES = ["👍", "😂", "😱", "🔥", "🚀", "📉", "🤝", "😎"];
const COOLDOWN_MS = 3000;

export function EmotePicker({ onPick }: { onPick: (e: string) => void }) {
  const [open, setOpen] = useState(false);
  const [coolUntil, setCoolUntil] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  const cooling = Date.now() < coolUntil;
  return (
    <div className="emotepick" ref={ref}>
      <button className="pill" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Emotes" title="Emotes" disabled={cooling}>
        <Icon name="emote" size={14} /> <span className="pill-label">Emote</span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div className="emotepick-pop glass" initial={{ opacity: 0, y: -6, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.15 }}>
            {EMOTES.map((e) => (
              <button
                key={e}
                onClick={() => {
                  onPick(e);
                  setOpen(false);
                  setCoolUntil(Date.now() + COOLDOWN_MS);
                  setTimeout(() => setCoolUntil(0), COOLDOWN_MS);
                }}
              >
                {e}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
