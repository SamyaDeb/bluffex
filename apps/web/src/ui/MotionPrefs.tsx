"use client";
// prefers-reduced-motion means fades only (Phase 10): with reducedMotion "user", motion skips
// every transform animation (slides, flips, scales, pulses) and keeps opacity and colour.
import { MotionConfig } from "motion/react";

export function MotionPrefs({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
