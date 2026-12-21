// The tutorial hand (doc 12 §5, Priority 2): one scripted hand against one labelled bot, on
// the mock engine, with a scripted price path. Fully offline: no chain, no wallet, no faucet.
// The deal, the bot's actions and the price always give the same lessons, whatever pace the
// player reads at:
//   Pre-flop: the bot (button, small blind) calls; you raise to 2; the bot calls.
//   Flop: you bet 1; the bot raises while SOL is going up, against its SHORT hand; you call.
//   Turn: you turn on Cash Out and check, locking your score at the TURN price; the bot checks.
//   River: you check, the bot checks.
//   Showdown: you cashed out at TURN, above OPEN, so your LONG 4× beats the bot's SHORT 2×.
import type { ActionKind, TableView } from "@/game/types";
import type { PriceTape } from "@/game/priceTape";
import type { EngineOptions } from "@/mock/engine";

export const HERO = 0;
export const BOT = 1;
export const BOT_NAME = "Tutor";

/** You: LONG 3× + LONG 1× = LONG 4×. The bot: SHORT 3× + LONG 1× = SHORT 2×. */
export const TUTORIAL_DEAL: NonNullable<EngineOptions["script"]> = [{ cards: { [HERO]: [3, 1], [BOT]: [-3, 1] }, button: BOT }];
/** The bot's actions in order: call the blind, call your raise, raise your flop bet, check, check. */
export const TUTORIAL_BOT: Record<number, ActionKind[]> = { [BOT]: ["call", "call", "raise", "check", "check"] };

export function tutorialEngineOptions(tape: PriceTape): EngineOptions {
  return {
    tape,
    seats: 2,
    heroName: "You",
    botNames: [BOT_NAME],
    boardSource: "practice",
    script: TUTORIAL_DEAL,
    botScript: TUTORIAL_BOT,
    firstHandDelayMs: 1200,
    noHeroClock: true,
    oneHand: true,
  };
}

export type Target = "cards" | "pot" | "raise" | "chart" | "call" | "bet" | "check" | "bot" | "cashout" | null;

export interface TutorialStep {
  /** 1–7, the bubble shown; 0 before the cards arrive. */
  n: number;
  text: string;
  /** A second line when it is your turn inside a step (the action to take). */
  hint?: string;
  /** What the bubble points at. */
  target: Target;
  /** The only action allowed now (others are off); null when it is not your turn. */
  only: ActionKind | null;
  /** The bubble waits for Next. */
  next: boolean;
}

/** Doc 12 §5 wording, with button names as they read on screen (doc 12 §2: amounts on buttons). */
export const STEP_TEXT: Record<number, string> = {
  1: "Your hole cards: LONG 3× + LONG 1× = LONG 4×. You win if SOL rises. Only you can see them.",
  2: "Blinds are in. Pre-flop: bet on your hand before the chart moves.",
  3: "Fixed limit: bets are 1 now, 2 on the turn and river. Try Raise to 2 (a raise of 1).",
  4: "The open price is locked. The flop is 5 seconds of live chart. No betting while it runs.",
  5: "The bot raised while the price moved against it. Bluff? Call to find out.",
  6: "Cash Out: you're ahead. Lock your score at the TURN price; the river can't change it, and nobody sees you did.",
  7: "Showdown: you cashed out at TURN, above the open price, so your LONG 4× beats the bot's SHORT 2×. You take the pot.",
};
export const STEPS = Object.keys(STEP_TEXT).length;
export const FINAL_TEXT = "You're ready. Real table?";

/** Which bubble shows for this table state. `acked` is how many Next presses so far. */
export function tutorialStep(v: TableView, acked: number): TutorialStep {
  const s = (n: number, target: Target, only: ActionKind | null = null, next = false, hint?: string): TutorialStep => ({ n, text: STEP_TEXT[n], target, only, next, hint });
  if (v.result) return s(STEPS, "bot", null, true);
  if (!v.heroCards) return { n: 0, text: "Dealing your first hand…", target: null, only: null, next: false };
  if (acked < 1) return s(1, "cards", null, true);
  if (acked < 2) return s(2, "pot", null, true);
  const myTurn = v.actor === HERO && !!v.heroLegal;
  const legal = v.heroLegal;
  const hero = v.seats[HERO];
  // a chart window: the first one (OPEN and the flop) is step 4; the later ones belong to step 5
  if (v.stage === "window") {
    if (v.window?.key === "p1" || v.street === "preflop") return s(4, "chart");
    if (v.heroCashOut?.locked) return s(6, "chart", null, false, "Locked at the TURN price. The river can't change your score.");
    return s(5, "chart", null, false, "The next price is on its way.");
  }
  if (v.street === "preflop") return s(3, "raise", myTurn ? "raise" : null, false, myTurn ? "Your turn: press Raise to 2." : "The bot is acting.");
  if (v.street === "flop") {
    if (myTurn && legal?.bet != null) return s(4, "bet", "bet", false, "The flop is in. Your turn: press Bet 1.");
    if (myTurn && legal?.call != null) return s(5, "call", "call");
    if (hero?.last?.kind === "call") return s(5, "chart");
    return s(4, "bot", null, false, "Now the bot acts.");
  }
  // turn: Cash Out, then check; the river, already locked: check to the end
  const cash = v.heroCashOut;
  if (v.street === "turn" && myTurn && cash && !cash.locked) {
    return cash.armed ? s(6, "check", "check", false, "Cash out is on. Press Check: the lock goes with it.") : s(6, "cashout", null, false, "Turn on Cash out: it goes with your next action.");
  }
  if (cash?.locked) return s(6, myTurn ? "check" : "chart", myTurn ? "check" : null, false, myTurn ? "Locked. The river can't change your score now. Press Check." : "Locked at the TURN price. The river can't change your score.");
  return s(5, myTurn ? "check" : "chart", myTurn ? "check" : null, false, myTurn ? "Your turn: press Check to see the next price." : "The next price is on its way.");
}

/**
 * The scripted price: flat around $150 before OPEN, up during the flop window (against the
 * bot's SHORT), a small dip on the turn that stays above OPEN, and higher again into CLOSE.
 * The tutorial sets the level for each part of the hand; the feed eases toward it with a
 * small fixed wiggle, so the line looks alive and the order of prices never changes.
 */
export const BASE_PRICE = 15_000_000_000; // $150.00 in the tape's units (1e-8 USD)
export const LEVEL_PCT: Record<"pre" | "flop" | "turn" | "river", number> = { pre: 0, flop: 0.3, turn: 0.18, river: 0.42 };

export function levelFor(v: TableView): keyof typeof LEVEL_PCT {
  if (v.stage === "window" && v.window) return v.window.key === "p1" ? "flop" : v.window.key === "p2" ? "turn" : "river";
  if (v.street === "flop") return "flop";
  if (v.street === "turn") return "turn";
  if (v.street === "river") return "river";
  return "pre";
}

export class TutorialFeed {
  private price = BASE_PRICE;
  private targetPct = 0;
  private id: ReturnType<typeof setInterval> | null = null;
  private k = 0;
  constructor(private readonly tape: PriceTape) {}

  /** 40 s of flat history so the chart has a line from the first frame. */
  backfill(now = Date.now()) {
    for (let i = 400; i > 0; i--) this.tape.push(now - i * 100, this.wiggled(BASE_PRICE, i));
  }
  setLevel(level: keyof typeof LEVEL_PCT) {
    this.targetPct = LEVEL_PCT[level];
  }
  start() {
    this.id ??= setInterval(() => this.tick(), 100);
  }
  stop() {
    if (this.id) clearInterval(this.id);
    this.id = null;
  }
  tick(now = Date.now()) {
    const target = BASE_PRICE * (1 + this.targetPct / 100);
    this.price += (target - this.price) * 0.12; // reaches the level within about 2 s
    this.tape.push(now, this.wiggled(this.price, ++this.k));
  }
  /** At most ±0.01 %: far smaller than the gaps between levels. */
  private wiggled(p: number, k: number) {
    return Math.round(p * (1 + (Math.sin(k * 0.7) * 0.6 + Math.sin(k * 0.23) * 0.4) * 0.0001));
  }
}

// ---------- offered once to new players; replayable from Rules ----------

const KEY = "bluffex.tutorial";
export type TutorialMark = "done" | "skipped" | "offered";

export function tutorialMark(): TutorialMark | null {
  try {
    return (localStorage.getItem(KEY) as TutorialMark | null) ?? null;
  } catch {
    return null;
  }
}
export function markTutorial(m: TutorialMark) {
  try {
    if (m === "done" || !localStorage.getItem(KEY)) localStorage.setItem(KEY, m);
  } catch {
    // storage off: the offer may show again, nothing else
  }
}
