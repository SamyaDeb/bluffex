"use client";
// prefers-reduced-motion, safe for hydration: the server and the first client render both say
// false, then React re-renders with the real value. motion's useReducedMotion reads it during
// the first render, so markup that depends on it differed from the server's (React error 418).
import { useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";
const subscribe = (cb: () => void) => {
  const m = window.matchMedia(QUERY);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

export function useReduced(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
