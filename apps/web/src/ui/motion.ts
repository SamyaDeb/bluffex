// Motion tokens (plan A6). Every duration in the app comes from here.
export const ease = [0.2, 0.8, 0.2, 1] as const;
export const spring = { type: "spring", stiffness: 500, damping: 30 } as const;

export const T = {
  slide: 0.25,
  dealStagger: 0.09,
  flip: 0.3,
  chips: 0.4,
  sweep: 0.4,
  push: 0.6,
  pin: 0.35,
  label: 0.15,
  revealHold: 0.6,
  fade: 0.15,
} as const;

/** How long the presentation layer holds a state before showing the next one (ms). */
export const DWELL = {
  deal: 900,
  action: 450,
  streetEnd: 500,
  capture: 600,
  showdown: 1600,
  settle: 2400,
} as const;
