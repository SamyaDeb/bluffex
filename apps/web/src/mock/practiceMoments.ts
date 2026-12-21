// Practice moments, on this device only. Found with the same rules as live moments, from the
// practice table's own hands; they are labelled as practice everywhere and can never be minted.
import { useSyncExternalStore } from "react";
import { countMoments, emptyMoments, practiceHand, PRACTICE_WALLET, type Earned, type MomentId, type MomentsState } from "@/game/moments";

const KEY = "bluffex.practiceMoments.v1";
let state: MomentsState | null = null;
const subs = new Set<() => void>();
const load = (): MomentsState => {
  if (state) return state;
  try {
    state = { ...emptyMoments(), ...JSON.parse(localStorage.getItem(KEY) ?? "null") };
  } catch {
    state = emptyMoments();
  }
  return state!;
};
let snapshot: Earned[] = [], loaded = false;
const refresh = () => {
  const e = load().wallets[PRACTICE_WALLET]?.earned ?? {};
  snapshot = Object.values(e) as Earned[];
};

export const practiceMoments = {
  /** Counts a settled practice hand; returns the moments it newly earned. */
  record(view: Parameters<typeof practiceHand>[0]): MomentId[] {
    const p = practiceHand(view);
    if (!p) return [];
    const s = load();
    delete s.counted.practice; // practice hand numbers restart with each table
    const r = countMoments(s, p.hand, p.seats);
    if (!r?.earned.length) return [];
    try {
      localStorage.setItem(KEY, JSON.stringify(s, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
    } catch {}
    refresh();
    subs.forEach((f) => f());
    return r.earned.map((e) => e.moment);
  },
  list(): Earned[] {
    if (!loaded) (loaded = true), refresh();
    return snapshot;
  },
};
const NONE: Earned[] = [];
export function usePracticeMoments(): Earned[] {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => practiceMoments.list(),
    () => NONE,
  );
}
