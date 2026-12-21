"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cardBackOf, tableThemeOf } from "@/game/cosmetics";
import { outcomeFromView } from "@/game/outcome";
import { PriceTape, SimulatedFeed } from "@/game/priceTape";
import { levelFromXp } from "@/game/progression";
import type { ActionKind, TableView } from "@/game/types";
import { MockEngine } from "@/mock/engine";
import { progress, useProgress } from "@/mock/progressStore";
import { EmotePicker } from "@/ui/shell/EmotePicker";
import { SettingsButton } from "@/ui/shell/Settings";
import { play, unlockAudio } from "@/ui/sound";
import { TableScene } from "@/ui/table/Table";
import { TableHud } from "@/ui/table/TopBar";
import { usePracticeHooks } from "@test-hooks";
import type { MomentId } from "@/game/moments";
import { practiceMoments } from "@/mock/practiceMoments";
import { PracticeMomentToast } from "@/ui/live/Moments";

const BOT_EMOTES = ["🤖", "👍", "😎"];

export function PracticeTable({ seats, demo }: { seats: number; demo?: boolean }) {
  const { engine, feed, tape } = useMemo(() => {
    const tape = new PriceTape();
    const feed = new SimulatedFeed(tape);
    const engine = new MockEngine({ tape, seats, boardSource: "simulated" });
    return { engine, feed, tape };
  }, [seats]);

  useEffect(() => {
    feed.backfill(40);
    feed.start();
    engine.start();
    const unlock = () => unlockAudio();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      engine.destroy();
      feed.stop();
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [engine, feed]);

  const raw = useSyncExternalStore(engine.subscribe, engine.getView, engine.getView);
  usePracticeHooks(
    useCallback(() => engine.getView().prices.p0?.price ?? null, [engine]),
    useCallback(() => tape.last()?.price ?? null, [tape]),
  );
  const prog = useProgress();
  const lvl = levelFromXp(prog.xp);
  const [pending, setPending] = useState<ActionKind | null>(null);
  const [reward, setReward] = useState<{ lines: { label: string; xp: number; private?: boolean }[]; levelUp: number | null } | null>(null);
  const [practiceToast, setPracticeToast] = useState<MomentId[]>([]);
  const [emotes, setEmotes] = useState<Record<number, string | null>>({});
  const emoteTimers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});

  // Public progression on the hero's pod; bots have none.
  const view = useMemo<TableView>(() => {
    if (raw.heroSeat === null || !raw.seats[raw.heroSeat]) return raw;
    const seats = raw.seats.slice();
    seats[raw.heroSeat] = { ...seats[raw.heroSeat]!, meta: { level: lvl.level, progress: lvl.progress, streak: prog.stats.winStreak } };
    return { ...raw, seats };
  }, [raw, lvl.level, lvl.progress, prog.stats.winStreak]);

  // An action counts as done only once the table state shows it.
  useEffect(() => {
    if (pending && raw.actor !== raw.heroSeat) setPending(null);
  }, [raw, pending]);

  const showEmote = useCallback((seat: number, e: string) => {
    clearTimeout(emoteTimers.current[seat]);
    setEmotes((m) => ({ ...m, [seat]: e }));
    emoteTimers.current[seat] = setTimeout(() => setEmotes((m) => ({ ...m, [seat]: null })), 2200);
  }, []);

  // Settle → XP (private flags computed here, from our own cards, and kept on this device).
  const lastHand = useRef(0);
  useEffect(() => {
    if (!raw.result || lastHand.current === raw.handNumber) return;
    lastHand.current = raw.handNumber;
    const o = outcomeFromView(raw, tape.last()?.price ?? null, progress.isFirstOfDay());
    const delay = raw.stage === "showdown" ? 2600 : 1400;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const fresh = practiceMoments.record(raw);
    if (fresh.length) timers.push(setTimeout(() => setPracticeToast(fresh), delay));
    if (o) {
      const r = progress.record(o);
      if (r && (r.lines.length || r.levelAfter > r.levelBefore)) {
        timers.push(
          setTimeout(() => {
            const extra = [...r.missionsDone.map((m) => ({ label: `Mission: ${m.title}`, xp: 0 })), ...r.achievements.map((a) => ({ label: `Achievement unlocked`, xp: 0, id: a }))];
            setReward({ lines: [...r.lines.filter((l) => l.xp > 0), ...extra.map(({ label, xp }) => ({ label, xp }))], levelUp: r.levelAfter > r.levelBefore ? r.levelAfter : null });
            if (r.levelAfter > r.levelBefore) play("levelup");
            else if (r.missionsDone.length) play("claim");
          }, delay),
        );
        timers.push(setTimeout(() => setReward(null), delay + 3200));
      }
    }
    // Labelled bots sometimes react after winning (public info only).
    for (const w of raw.result.winners) {
      const s = raw.seats[w];
      if (s?.isBot && Math.random() < 0.35) timers.push(setTimeout(() => showEmote(w, BOT_EMOTES[Math.floor(Math.random() * BOT_EMOTES.length)]), delay));
    }
    return () => timers.forEach(clearTimeout);
  }, [raw, tape, showEmote]);

  const onAct = useCallback(
    (a: ActionKind) => {
      setPending(a);
      engine.act(a).catch(() => setPending(null));
    },
    [engine],
  );

  return (
    <main className="table-page is-hud">
      <TableHud
        view={view}
        balance={70_000_000}
        right={
          <>
            <EmotePicker onPick={(e) => raw.heroSeat !== null && showEmote(raw.heroSeat, e)} />
            {demo && (
              <button className="pill" onClick={() => engine.missNextCapture()} title="Demo: make the next price capture miss">
                Miss next capture
              </button>
            )}
            <SettingsButton />
          </>
        }
      />
      <PracticeMomentToast moments={practiceToast} onClose={() => setPracticeToast([])} />
      <TableScene
        view={view}
        tape={tape}
        pendingAction={pending}
        onAct={onAct}
        onSitBack={() => engine.sitBackIn()}
        onCashOut={(on) => engine.setCashOut(on)}
        xp={lvl}
        reward={reward}
        emotes={emotes}
        peekMode={prog.peekMode}
        cardBack={cardBackOf(prog.equipped.back)}
        tableTheme={tableThemeOf(prog.equipped.theme)}
      />
    </main>
  );
}
