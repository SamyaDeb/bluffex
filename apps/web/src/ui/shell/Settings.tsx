"use client";
// Settings drawer: sound mixer, graphics quality, peek mode, reduced motion note.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { progress, useProgress } from "@/mock/progressStore";
import { Icon } from "../primitives";
import { getMix, onMix, play, setMix, unlockAudio } from "../sound";

export function SettingsButton() {
  const [open, setOpen] = useState(false);
  // The drawer goes on the page itself: inside a blurred plate, like the table's corner, a
  // fixed panel would be held to the plate's own box.
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.body), []);
  return (
    <>
      <button className="pill" onClick={() => setOpen(true)} aria-label="Settings" aria-expanded={open} title="Settings">
        <Icon name="settings" size={14} /> <span className="pill-label">Settings</span>
      </button>
      {host && createPortal(<SettingsDrawer open={open} onClose={() => setOpen(false)} />, host)}
    </>
  );
}

export function SettingsDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mix, setLocal] = useState(getMix);
  const prog = useProgress();
  useEffect(() => {
    setLocal(getMix());
    return onMix(setLocal);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="drawer-scrim" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
          <motion.aside
            className="drawer glass"
            role="dialog"
            aria-label="Settings"
            initial={{ x: 420 }}
            animate={{ x: 0 }}
            exit={{ x: 420 }}
            transition={{ type: "spring", stiffness: 380, damping: 36 }}
          >
            <header className="drawer-head">
              <b className="display">Settings</b>
              <button className="pill" onClick={onClose}>
                Close
              </button>
            </header>
            <section>
              <h3>Sound</h3>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={!mix.muted}
                  onChange={(e) => {
                    unlockAudio();
                    setMix({ muted: !e.target.checked });
                  }}
                />
                Sound on
              </label>
              <label className="slider">
                Effects
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={mix.sfx}
                  onChange={(e) => {
                    unlockAudio();
                    setMix({ sfx: Number(e.target.value) });
                  }}
                  onPointerUp={() => play("chip")}
                />
              </label>
              <label className="slider">
                Music
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={mix.music}
                  onChange={(e) => {
                    unlockAudio();
                    setMix({ music: Number(e.target.value) });
                  }}
                />
              </label>
              <label className="toggle">
                <input
                  type="checkbox"
                  data-testid="cross-tick"
                  checked={mix.crossTick}
                  onChange={(e) => {
                    unlockAudio();
                    setMix({ crossTick: e.target.checked });
                    if (e.target.checked) play("tick");
                  }}
                />
                Tick when the price crosses OPEN
              </label>
              <p className="muted small">All sounds are synthesized in the browser. Sound is off until you turn it on; music and the OPEN tick are off by default.</p>
            </section>
            <section>
              <h3>Privacy</h3>
              <label className="toggle">
                <input type="checkbox" checked={prog.peekMode} onChange={(e) => progress.setPeekMode(e.target.checked)} />
                Peek mode: keep my cards face down until I press them
              </label>
            </section>
            <section>
              <h3>Progress</h3>
              <p className="muted small">Practice progress is saved on this device only.</p>
              <button
                className="pill"
                onClick={() => {
                  if (confirm("Reset all practice progress on this device?")) progress.reset();
                }}
              >
                Reset progress
              </button>
            </section>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
