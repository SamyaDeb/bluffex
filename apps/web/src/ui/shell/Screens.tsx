"use client";
// Missions, profile, locker and leaderboard screens (doc 13 §3, §6).
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { fetchBoard, myWallet, progressConfigured, type BoardRow } from "@/chain/progress";
import { Collection } from "@/ui/live/Moments";
import { usdc } from "@/game/format";
import { cardBackOf } from "@/game/cosmetics";
import { ACHIEVEMENTS, COSMETICS, isEquippable, levelFromXp, rankOf, rewardName, type Cosmetic, type MissionDef } from "@/game/progression";
import { dailyMissions, progress, storyMissions, useProgress, weeklyMissions } from "@/mock/progressStore";
import { Icon, LevelRing, RankBadge } from "../primitives";
import { play } from "../sound";
import { CasinoCard } from "../table/CasinoCard";
import { SeasonBoard } from "./SeasonBoard";
import { ShellPage } from "./ShellNav";

// ---------- missions ----------

export function MissionsScreen() {
  const p = useProgress();
  const [chest, setChest] = useState<{ xp: number; reward?: string } | null>(null);
  const claim = (m: MissionDef) => {
    const r = progress.claim(m);
    if (!r) return;
    play("claim");
    setChest(r);
    setTimeout(() => setChest(null), 2400);
  };
  const storyNext = storyMissions().findIndex((m) => (p.story.progress[m.id] ?? 0) < m.goal || !p.story.claimed.includes(m.id));
  return (
    <ShellPage title="MISSIONS" kicker="Earn XP and cosmetics. Never chips.">
      <div className="mgrid">
        <MissionList title="Daily" sub="New set every day" list={dailyMissions()} book={p.daily} onClaim={claim} />
        <MissionList title="Weekly" sub="New set every week" list={weeklyMissions()} book={p.weekly} onClaim={claim} />
        <MissionList title="Story" sub="One at a time" list={storyMissions().slice(0, Math.max(1, storyNext + 1))} book={p.story} onClaim={claim} />
      </div>
      <AnimatePresence>
        {chest && (
          <motion.div className="chestpop" initial={{ opacity: 0, scale: 0.4, rotate: -10 }} animate={{ opacity: 1, scale: 1, rotate: 0 }} exit={{ opacity: 0, scale: 1.2 }} transition={{ type: "spring", stiffness: 300, damping: 14 }}>
            <Icon name="chest" size={64} />
            <b className="neon neon-gold">+{chest.xp} XP</b>
            {chest.reward && <span>Unlocked: {rewardName(chest.reward)}</span>}
          </motion.div>
        )}
      </AnimatePresence>
    </ShellPage>
  );
}

function MissionList({ title, sub, list, book, onClaim }: { title: string; sub: string; list: MissionDef[]; book: { progress: Record<string, number>; claimed: string[] }; onClaim: (m: MissionDef) => void }) {
  return (
    <section className="hubcard glass">
      <div className="hubcard-head">
        <b className="display">{title}</b>
        <span className="muted small">{sub}</span>
      </div>
      {list.map((m) => {
        const v = book.progress[m.id] ?? 0;
        const done = v >= m.goal;
        const claimed = book.claimed.includes(m.id);
        return (
          <div key={m.id} className={`mcard ${done ? "is-done" : ""}`}>
            <div className="mcard-top">
              <span>{m.title}</span>
              <span className="mono mcard-xp">+{m.xp} XP</span>
            </div>
            <div className="mrow">
              <span className="mrow-bar">
                <span style={{ width: `${(v / m.goal) * 100}%` }} />
              </span>
              <span className="mono mrow-n">
                {v}/{m.goal}
              </span>
              {done && !claimed && (
                <button className="nbtn nbtn-gold mclaim" onClick={() => onClaim(m)}>
                  Claim
                </button>
              )}
              {claimed && <span className="mclaimed">✓ claimed</span>}
            </div>
            {m.reward && <span className="muted small">Reward: {rewardName(m.reward)}</span>}
          </div>
        );
      })}
    </section>
  );
}

// ---------- profile ----------

export function ProfileScreen() {
  const p = useProgress();
  const lvl = levelFromXp(p.xp);
  const s = p.stats;
  const tiles: [string, string][] = [
    ["Hands", String(s.hands)],
    ["Wins", String(s.wins)],
    ["Win rate", s.hands ? `${Math.round((s.wins / s.hands) * 100)}%` : "—"],
    ["Showdown wins", String(s.showdownWins)],
    ["Best pot", s.bestPot ? usdc(s.bestPot) : "—"],
    ["Best streak", String(s.bestStreak)],
  ];
  return (
    <ShellPage title="PROFILE" kicker="Practice stats on this device">
      <div className="prof">
        <section className="hubcard glass prof-card">
          <LevelRing progress={lvl.progress} size={120}>
            <span className="avatar prof-avatar" data-seat={0}>
              Y
            </span>
          </LevelRing>
          <RankBadge level={lvl.level} size={44} />
          <b className="display prof-rank">{rankOf(lvl.level)}</b>
          <span className="mono muted">
            Level {lvl.level} · {lvl.into} / {lvl.need} XP
          </span>
        </section>
        <section className="prof-tiles">
          {tiles.map(([k, v]) => (
            <div key={k} className="hubcard glass tile">
              <span className="muted small">{k}</span>
              <b className="display">{v}</b>
            </div>
          ))}
          <div className="hubcard glass tile tile-private" title="Only you can see this">
            <span className="muted small">
              <Icon name="lock" size={11} /> Bluffs landed
            </span>
            <b className="display">{s.bluffWins}</b>
          </div>
          <div className="hubcard glass tile tile-private" title="Only you can see this">
            <span className="muted small">
              <Icon name="lock" size={11} /> Good folds
            </span>
            <b className="display">{s.correctFolds}</b>
          </div>
        </section>
      </div>
      <h2 className="shell-h2">Achievements</h2>
      <div className="achgrid">
        {ACHIEVEMENTS.map((a) => {
          const got = p.achievements.includes(a.id);
          return (
            <div key={a.id} className={`ach glass ${got ? "is-got" : ""}`}>
              <span className="ach-icon">{a.icon}</span>
              <b>{a.title}</b>
              <span className="muted small">{a.desc}</span>
            </div>
          );
        })}
      </div>
      <p className="muted small" style={{ marginTop: 24 }}>
        Bluffs and good folds are worked out from your own cards on this device and are never shared.
      </p>
      <Collection />
    </ShellPage>
  );
}

// ---------- locker ----------

const SLOT_NAME: Record<Cosmetic["slot"], string> = { back: "Card backs", theme: "Table themes", fx: "Win effects", chips: "Chips", frame: "Avatar frames" };

export function LockerScreen() {
  const p = useProgress();
  const slots = Array.from(new Set(COSMETICS.map((c) => c.slot)));
  return (
    <ShellPage title="LOCKER" kicker="Earned only. Nothing here is for sale.">
      {slots.map((slot) => (
        <section key={slot}>
          <h2 className="shell-h2">{SLOT_NAME[slot]}</h2>
          <div className="lockgrid">
            {COSMETICS.filter((c) => c.slot === slot).map((c) => {
              const ready = isEquippable(c);
              const owned = ready && p.unlocked.includes(c.id);
              const on = owned && p.equipped[slot] === c.id;
              return (
                <button
                  key={c.id}
                  className={`lockitem glass ${owned ? "" : "is-locked"} ${on ? "is-on" : ""}`}
                  disabled={!owned}
                  onClick={() => {
                    progress.equip(slot, c.id);
                    play("click");
                  }}
                >
                  <span className="lockitem-art casino">{slot === "back" ? <CasinoCard value={null} size="md" faceDown back={cardBackOf(c.id)} /> : <span className={`swatchart sw-${c.id}`} />}</span>
                  <b>{c.name}</b>
                  <span className="muted small">{!ready ? "Coming soon" : owned ? (on ? "Equipped" : "Tap to equip") : c.how}</span>
                  {!owned && (
                    <span className="lockitem-lock">
                      <Icon name="lock" size={16} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </ShellPage>
  );
}

// ---------- leaderboard ----------

/** Sample rows until services/progress exists. Humans only; bots never rank. */
const SAMPLE = [
  { name: "satoshi_s", level: 34, wins: 412 },
  { name: "chartwitch", level: 29, wins: 361 },
  { name: "flatliner", level: 22, wins: 240 },
  { name: "degen_dan", level: 18, wins: 198 },
  { name: "candle_kid", level: 12, wins: 120 },
];

export function LeaderboardScreen() {
  const [board, setBoard] = useState<BoardRow[] | "error" | null>(null);
  const [me, setMe] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    myWallet().then((w) => live && setMe(w), () => {});
    if (progressConfigured())
      fetchBoard().then(
        (rows) => live && setBoard(rows),
        () => live && setBoard("error"),
      );
    return () => {
      live = false;
    };
  }, []);
  return (
    <ShellPage title="LEADERBOARD" kicker="People only. Bots never rank.">
      <SeasonBoard me={me} />
      {board && board !== "error" ? (
        <LiveBoard rows={board} me={me} />
      ) : (
        <SampleBoard note={board === "error" ? "The progress service cannot be reached; showing sample data." : undefined} />
      )}
    </ShellPage>
  );
}

const short = (w: string) => `${w.slice(0, 4)}…${w.slice(-4)}`;

function LiveBoard({ rows, me }: { rows: BoardRow[]; me: string | null }) {
  return (
    <section>
      <h2 className="board-title display">XP</h2>
      <p className="sample-note" data-testid="board-live">
        Counted by the progress service from public results of settled hands on devnet. Bots are never ranked: the program flags their seats.
      </p>
      {rows.length === 0 && <p className="muted">No hands counted yet.</p>}
      <ol className="lboard" data-testid="board-rows">
        {rows.map((r) => (
          <li key={r.wallet} className={`lrow glass ${r.wallet === me ? "is-me" : ""} ${r.place <= 3 ? `top${r.place}` : ""}`} data-wallet={r.wallet}>
            <span className="lrow-pos display">{r.place}</span>
            <RankBadge level={r.level} size={26} />
            <b className="lrow-name mono">{r.wallet === me ? "You" : short(r.wallet)}</b>
            <span className="muted">Lv {r.level}</span>
            <span className="mono lrow-wins">
              {r.xp} XP · {r.wins} wins
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function SampleBoard({ note }: { note?: string }) {
  const p = useProgress();
  const lvl = levelFromXp(p.xp);
  const rows = [...SAMPLE, { name: "You", level: lvl.level, wins: p.stats.wins, me: true }].sort((a, b) => b.wins - a.wins);
  return (
    <section>
      <h2 className="board-title display">XP</h2>
      <p className="sample-note">{note ?? "Sample data: the real board arrives with the progress service."} Bots never appear here.</p>
      <ol className="lboard">
        {rows.map((r, i) => (
          <motion.li key={r.name} className={`lrow glass ${"me" in r ? "is-me" : ""} ${i < 3 ? `top${i + 1}` : ""}`} initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.05 }}>
            <span className="lrow-pos display">{i + 1}</span>
            <RankBadge level={r.level} size={26} />
            <b className="lrow-name">{r.name}</b>
            <span className="muted">Lv {r.level}</span>
            <span className="mono lrow-wins">{r.wins} wins</span>
          </motion.li>
        ))}
      </ol>
    </section>
  );
}
