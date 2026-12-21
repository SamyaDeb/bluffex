"use client";
// Dev-only stand-in for services/progress (doc 13 §7). Lives in the browser's
// localStorage so private flags never leave this device. The real service will
// receive only public settled-hand data and reuse src/game/progression.ts.
import { useSyncExternalStore } from "react";
import {
  COSMETICS,
  DAILY_POOL,
  STORY,
  WEEKLY_POOL,
  isEquippable,
  levelFromXp,
  newAchievements,
  pickMissions,
  privateFlags,
  xpForHand,
  type Cosmetic,
  type HandOutcome,
  type MissionDef,
  type PrivateFlags,
  type Stats,
  type XpLine,
} from "@/game/progression";

const KEY = "mh.progress.v1";
const DAY = 86_400_000;

interface MissionBook {
  period: number;
  progress: Record<string, number>;
  claimed: string[];
}

export interface ProgressState {
  name: string;
  xp: number;
  stats: Stats;
  achievements: string[];
  unlocked: string[];
  equipped: Partial<Record<Cosmetic["slot"], string>>;
  daily: MissionBook;
  weekly: MissionBook;
  story: MissionBook;
  dailyStreak: { count: number; lastDay: number; freezeWeek: number };
  recent: { handId: string; net: number; won: boolean; flags: PrivateFlags }[];
  /** Hole cards stay face down until pressed. */
  peekMode: boolean;
}

export interface HandReward {
  handId: string;
  lines: XpLine[];
  total: number;
  levelBefore: number;
  levelAfter: number;
  achievements: string[];
  missionsDone: MissionDef[];
  flags: PrivateFlags;
  unlocks: string[];
}

const today = () => Math.floor(Date.now() / DAY);

function fresh(): ProgressState {
  const d = today();
  return {
    name: "You",
    xp: 0,
    stats: { hands: 0, wins: 0, showdownWins: 0, bluffWins: 0, correctFolds: 0, bestPot: 0, winStreak: 0, bestStreak: 0, noTimeoutRun: 0 },
    achievements: [],
    unlocked: COSMETICS.filter((c) => c.level === 1).map((c) => c.id),
    equipped: { back: "back-classic", theme: "theme-indigo" },
    daily: { period: d, progress: {}, claimed: [] },
    weekly: { period: Math.floor(d / 7), progress: {}, claimed: [] },
    story: { period: 0, progress: {}, claimed: [] },
    dailyStreak: { count: 0, lastDay: -1, freezeWeek: -1 },
    recent: [],
    peekMode: false,
  };
}

let state: ProgressState = fresh();
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) state = { ...fresh(), ...JSON.parse(raw) };
  } catch {
    state = fresh();
  }
  rollPeriods();
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage full or blocked: progress stays in memory */
  }
  listeners.forEach((l) => l());
}

function rollPeriods() {
  const d = today();
  if (state.daily.period !== d) state = { ...state, daily: { period: d, progress: {}, claimed: [] } };
  const w = Math.floor(d / 7);
  if (state.weekly.period !== w) state = { ...state, weekly: { period: w, progress: {}, claimed: [] } };
}

export function dailyMissions() {
  return pickMissions(DAILY_POOL, state.daily.period, 3);
}
export function weeklyMissions() {
  return pickMissions(WEEKLY_POOL, state.weekly.period, 2);
}
export function storyMissions() {
  return STORY;
}

function bookFor(m: MissionDef): "daily" | "weekly" | "story" {
  return m.kind;
}

export const progress = {
  get(): ProgressState {
    load();
    return state;
  },
  subscribe(fn: () => void) {
    load();
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  isFirstOfDay() {
    load();
    return state.dailyStreak.lastDay !== today();
  },

  record(o: HandOutcome): HandReward | null {
    load();
    rollPeriods();
    if (state.recent.some((r) => r.handId === o.handId)) return null;
    const flags = privateFlags(o);
    const lines = xpForHand(o, flags);
    const before = levelFromXp(state.xp).level;
    const s = { ...state.stats };
    if (o.played && !o.void) {
      s.hands++;
      if (o.won) {
        s.wins++;
        s.winStreak++;
        s.bestStreak = Math.max(s.bestStreak, s.winStreak);
      } else if (!o.split) s.winStreak = 0;
      if (o.won && o.wonAtShowdown) s.showdownWins++;
      if (flags.bluffWin) s.bluffWins++;
      if (flags.correctFold) s.correctFolds++;
      if (o.won) s.bestPot = Math.max(s.bestPot, o.potBase);
      s.noTimeoutRun = o.timedOut ? 0 : s.noTimeoutRun + 1;
    }
    // daily streak
    const d = today();
    let streak = state.dailyStreak;
    if (o.played && streak.lastDay !== d) {
      const gap = d - streak.lastDay;
      const week = Math.floor(d / 7);
      if (gap === 1) streak = { ...streak, count: streak.count + 1, lastDay: d };
      else if (gap === 2 && streak.freezeWeek !== week) streak = { count: streak.count + 1, lastDay: d, freezeWeek: week };
      else streak = { ...streak, count: 1, lastDay: d };
    }
    // missions
    const done: MissionDef[] = [];
    const bump = (list: MissionDef[], book: MissionBook): MissionBook => {
      const progressMap = { ...book.progress };
      for (const m of list) {
        const cur = progressMap[m.id] ?? 0;
        if (cur >= m.goal) continue;
        const next = Math.min(m.goal, cur + m.step(o, flags));
        progressMap[m.id] = next;
        if (next >= m.goal && cur < m.goal) done.push(m);
      }
      return { ...book, progress: progressMap };
    };
    const daily = bump(dailyMissions(), state.daily);
    const weekly = bump(weeklyMissions(), state.weekly);
    // story missions unlock one at a time
    const nextStory = STORY.find((m) => (state.story.progress[m.id] ?? 0) < m.goal);
    const story = nextStory ? bump([nextStory], state.story) : state.story;

    const total = lines.reduce((a, l) => a + l.xp, 0);
    const xp = state.xp + total;
    const after = levelFromXp(xp).level;
    const have = new Set(state.achievements);
    const ach = newAchievements(o, flags, s, after, have);
    const unlocks = COSMETICS.filter((c) => c.level !== undefined && c.level <= after && !state.unlocked.includes(c.id)).map((c) => c.id);

    state = {
      ...state,
      xp,
      stats: s,
      achievements: [...state.achievements, ...ach],
      unlocked: [...state.unlocked, ...unlocks],
      daily,
      weekly,
      story,
      dailyStreak: streak,
      recent: [{ handId: o.handId, net: o.netBase, won: o.won, flags }, ...state.recent].slice(0, 30),
    };
    save();
    return { handId: o.handId, lines, total, levelBefore: before, levelAfter: after, achievements: ach, missionsDone: done, flags, unlocks };
  },

  /** Claim a completed mission: XP plus its cosmetic, with a chest-pop in the UI. */
  claim(m: MissionDef): { xp: number; reward?: string } | null {
    load();
    const key = bookFor(m);
    const book = state[key];
    if ((book.progress[m.id] ?? 0) < m.goal || book.claimed.includes(m.id)) return null;
    state = {
      ...state,
      xp: state.xp + m.xp,
      [key]: { ...book, claimed: [...book.claimed, m.id] },
      unlocked: m.reward && !state.unlocked.includes(m.reward) ? [...state.unlocked, m.reward] : state.unlocked,
    };
    save();
    return { xp: m.xp, reward: m.reward };
  },

  equip(slot: Cosmetic["slot"], id: string) {
    load();
    const item = COSMETICS.find((c) => c.id === id && c.slot === slot);
    if (!item || !isEquippable(item) || !state.unlocked.includes(id)) return;
    state = { ...state, equipped: { ...state.equipped, [slot]: id } };
    save();
  },

  setPeekMode(on: boolean) {
    load();
    state = { ...state, peekMode: on };
    save();
  },

  reset() {
    state = fresh();
    save();
  },
};

const serverSnapshot = fresh();
export function useProgress(): ProgressState {
  return useSyncExternalStore(progress.subscribe, progress.get, () => serverSnapshot);
}
