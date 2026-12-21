"use client";
// Boot splash + hub (doc 13 §3): one big Quick Play, today's missions, streak, rank.
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { levelFromXp, rankOf } from "@/game/progression";
import { dailyMissions, useProgress } from "@/mock/progressStore";
import { Icon, LevelRing, PositionCard, RankBadge } from "../primitives";
import { play, unlockAudio } from "../sound";
import { ShellNav } from "./ShellNav";
import { warmUp } from "@/chain/live";
import { TutorialOffer } from "@/tutorial/Offer";

export function Hub() {
  const router = useRouter();
  const p = useProgress();
  const lvl = levelFromXp(p.xp);
  const [boot, setBoot] = useState(false);
  const [seats, setSeats] = useState(3);
  const [going, setGoing] = useState(false);
  const daily = dailyMissions();

  // Play now is one click away: log in to the PER and check the TEE already (A2).
  useEffect(() => warmUp(), []);
  useEffect(() => {
    if (sessionStorage.getItem("mh.booted")) return;
    sessionStorage.setItem("mh.booted", "1");
    setBoot(true);
  }, []);
  useEffect(() => {
    if (!boot) return;
    const id = setTimeout(() => setBoot(false), 1900);
    return () => clearTimeout(id);
  }, [boot]);

  const quickPlay = () => {
    unlockAudio();
    play("neon");
    setGoing(true);
    setTimeout(() => router.push(`/play?seats=${seats}`), 650);
  };

  return (
    <>
      <AnimatePresence>
        {boot && (
          <motion.div className="boot" initial={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4 }} onClick={() => setBoot(false)}>
            <span className="boot-logo neon neon-violet flicker-in">BLUFFEX</span>
            <span className="boot-sub">poker where the board is the SOL chart</span>
          </motion.div>
        )}
      </AnimatePresence>
      <ShellNav />
      <main className="hub">
        <TutorialOffer />
        <section className="hub-hero">
          <div className="hub-cards" aria-hidden>
            <PositionCard value={3} size="xl" />
            <PositionCard value={-2} size="xl" />
          </div>
          <h1 className="hub-title">
            <span className="neon neon-gold">BLUFF</span> <span className="neon neon-mint">THE</span> <span className="neon neon-pink">MARKET</span>
          </h1>
          <p className="hub-lede">Your hole cards are positions. The flop, turn and river are the live SOL price. You win the other players&apos; chips, never the market&apos;s.</p>
          <Link href="/live" className="nbtn nbtn-gold nbtn-big hub-play" data-testid="play-now">
            <Icon name="play" size={22} /> Play now
          </Link>
          <span className="hub-note">Real hand on Solana devnet · labelled bots · test USDC only · no real value</span>
          <div className="hub-live">
            <Link href="/create" className="pill">Create table</Link>
            <Link href="/lobby" className="pill">Lobby · join with link</Link>
            <Link href="/wallet" className="pill">Wallet</Link>
            <Link href="/rules" className="pill">Rules and fairness</Link>
          </div>
          <span className="hub-practice-label">Practice, on this device only</span>
          <div className="hub-seats" role="radiogroup" aria-label="Table size">
            {[2, 3, 4].map((n) => (
              <button key={n} role="radio" aria-checked={seats === n} className={seats === n ? "is-on" : ""} onClick={() => setSeats(n)}>
                <Icon name="users" size={14} /> {n === 2 ? "Heads-up" : `${n} seats`}
              </button>
            ))}
          </div>
          <button className="nbtn hub-play" onClick={quickPlay}>
            <Icon name="play" size={18} /> Practice
          </button>
          <span className="hub-note">Practice table · labelled bots · simulated price · test chips only</span>
        </section>

        <aside className="hub-side">
          <span className="hub-practice-label">Practice progress · this device only · not on-chain results</span>
          <Link href="/profile" className="hubcard glass hub-me">
            <LevelRing progress={lvl.progress} size={72}>
              <span className="avatar" data-seat={0}>
                Y
              </span>
            </LevelRing>
            <span className="hub-me-text">
              <b className="display">
                {rankOf(lvl.level)} · Lv {lvl.level}
              </b>
              <span className="muted mono">
                {lvl.into} / {lvl.need} XP
              </span>
            </span>
            <RankBadge level={lvl.level} size={34} />
          </Link>
          <div className="hubcard glass hub-streak">
            <Icon name="streak" size={22} />
            <span>
              <b className="display">{p.dailyStreak.count} day streak</b>
              <span className="muted"> · play one hand a day to keep it</span>
            </span>
          </div>
          <div className="hubcard glass">
            <div className="hubcard-head">
              <b className="display">Today&apos;s missions</b>
              <Link href="/missions" className="muted">
                All →
              </Link>
            </div>
            {daily.map((m) => {
              const v = p.daily.progress[m.id] ?? 0;
              return (
                <div key={m.id} className="mrow">
                  <span className="mrow-title">{m.title}</span>
                  <span className="mrow-bar">
                    <span style={{ width: `${(v / m.goal) * 100}%` }} />
                  </span>
                  <span className="mono mrow-n">
                    {v}/{m.goal}
                  </span>
                </div>
              );
            })}
          </div>
        </aside>
      </main>
      <AnimatePresence>{going && <motion.div className="wipe" initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.55, ease: [0.7, 0, 0.3, 1] }} />}</AnimatePresence>
    </>
  );
}
