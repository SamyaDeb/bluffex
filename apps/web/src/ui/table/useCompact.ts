"use client";
// Phones (doc 06, "Works at 360 px wide"): below about 900 px wide, or in landscape on a
// phone (short screens), the table uses its own layout (MobileTable) instead of scaling
// down the 1600×1000 desktop stage.
import { useSyncExternalStore } from "react";

export const COMPACT_QUERY = "(max-width: 900px), (max-height: 500px)";

const subscribe = (cb: () => void) => {
  const m = window.matchMedia(COMPACT_QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

export function useCompact(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(COMPACT_QUERY).matches, () => false);
}
