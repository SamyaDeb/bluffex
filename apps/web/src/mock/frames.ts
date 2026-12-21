// The 13 hand-stage design frames (doc 12 §5), built by replaying the fixture
// hands through the rules so every number on screen is a real rules outcome.
import fixture from "../../../../fixtures/demo-hands.json";
import { scriptedTape, type PriceTape } from "@/game/priceTape";
import type { ActionKind, Card, PriceKey, Street, TableStage, TableView } from "@/game/types";
import { DEFAULT_CONFIG, applyAction, capturePrice, settle, startHand, voidHand, type HandState } from "./rules";
import { emptyTable, viewFor, type TableState } from "./table";

export interface Frame {
  id: number;
  slug: string;
  title: string;
  note: string;
  view: TableView;
  tape: PriceTape;
  frozenAt: number;
}

type FH = (typeof fixture.hands)[number];
const byId = (id: string) => fixture.hands.find((h) => h.id.startsWith(id))!;

// Fixed timeline for the frames (ms). Arbitrary epoch; only differences matter.
const T0 = 1_000_000;
const TIMES: Record<PriceKey, number> = { p0: T0 + 9000, p1: T0 + 14000, p2: T0 + 28000, p3: T0 + 39000 };

function tapeFor(fh: FH, seed: number) {
  const P = fh.prices as Record<string, number | null>;
  const p0 = P.P0!;
  const anchors = [
    { t: T0 - 34000, price: p0 - 9_000_000 },
    { t: T0 - 20000, price: p0 + 6_000_000 },
    { t: T0 - 6000, price: p0 - 4_000_000 },
    { t: TIMES.p0, price: p0 },
  ];
  let last = p0;
  for (const k of ["P1", "P2", "P3"] as const) {
    const key = k.toLowerCase() as PriceKey;
    const v = P[k] ?? last + 3_000_000;
    // a wiggle between captures
    anchors.push({ t: TIMES[key] - 2600, price: Math.round((last + v) / 2 + (v - last) * 0.6 + 4_000_000 * (seed % 2 ? 1 : -1)) });
    anchors.push({ t: TIMES[key], price: v });
    last = v;
  }
  anchors.push({ t: TIMES.p3 + 6000, price: last - 2_000_000 });
  return scriptedTape(anchors, seed);
}

interface Step {
  street: Street;
  seat: number;
  action: ActionKind;
}

function stepsOf(fh: FH): Step[] {
  const out: Step[] = [];
  const streets = fh.streets as Record<string, { seat: number; action: string }[]>;
  for (const st of ["preflop", "flop", "turn", "river"] as Street[]) {
    for (const a of streets[st] ?? []) out.push({ street: st, seat: a.seat, action: a.action as ActionKind });
  }
  return out;
}

/** Apply the first n actions, capturing prices in between (captures stop at `capturesUpTo`). */
function play(fh: FH, n: number, capturesUpTo: PriceKey | "all" = "all"): HandState {
  const P = fh.prices as Record<string, number | null>;
  let h = startHand(DEFAULT_CONFIG, fh.seats, fh.button);
  const steps = stepsOf(fh);
  const order: PriceKey[] = ["p0", "p1", "p2", "p3"];
  const allow = (k: PriceKey) => capturesUpTo === "all" || order.indexOf(k) <= order.indexOf(capturesUpTo);
  const doCaptures = () => {
    while (h.phase === "capture") {
      const k: PriceKey | null = h.street === "preflop" ? (h.prices.p0 === null ? "p0" : "p1") : h.street === "flop" ? "p2" : h.street === "turn" ? "p3" : null;
      if (!k || !allow(k)) return;
      const v = P[k.toUpperCase()];
      if (v === null || v === undefined) return;
      h = capturePrice(h, k, v);
    }
  };
  for (let i = 0; i < n && i < steps.length; i++) {
    h = applyAction(h, steps[i].seat, steps[i].action).state;
    doCaptures();
  }
  return h;
}

function table(fh: FH, names: Record<number, [string, boolean]>, hand: HandState | null, stage: TableStage, extra: Partial<TableState> = {}): TableState {
  const maxSeats = Math.max(...fh.seats) + 1;
  const t = emptyTable(`frames-${fh.id}`, maxSeats, "practice");
  for (const s of fh.seats) {
    const [name, isBot] = names[s];
    t.seats[s] = { seat: s, name, isBot, stack: DEFAULT_CONFIG.stack, sittingOut: false, timeouts: 0 };
  }
  t.button = fh.button;
  t.handNumber = 42;
  t.hand = hand;
  t.stage = stage;
  t.cards = Object.fromEntries(Object.entries(fh.cards).map(([k, v]) => [Number(k), v as [Card, Card]]));
  if (hand) for (const k of ["p0", "p1", "p2", "p3"] as PriceKey[]) t.priceTimes[k] = hand.prices[k] !== null ? TIMES[k] : null;
  return Object.assign(t, extra);
}

function settled(t: TableState): TableState {
  const h = t.hand!;
  const r = settle(h, t.cards);
  t.settlement = r;
  t.uncalled = h.uncalled;
  for (const s of h.seats) t.seats[s]!.stack += r.net[s];
  return t;
}

export function buildFrames(): Frame[] {
  const H1 = byId("H1");
  const H2 = byId("H2");
  const H4 = byId("H4");
  const H5 = byId("H5");
  const n1 = { 0: ["You", false], 1: ["Alex", false], 2: ["Kip", true] } as Record<number, [string, boolean]>;
  const n2 = { 0: ["You", false], 1: ["Juno", true] } as Record<number, [string, boolean]>;
  const n5 = { 0: ["You", false], 1: ["Alex", false], 2: ["Kip", true], 3: ["Sam", false] } as Record<number, [string, boolean]>;
  const tape1 = tapeFor(H1, 3);
  const frames: Omit<Frame, "id">[] = [];
  const add = (slug: string, title: string, note: string, st: TableState, frozenAt: number, tape = tape1) =>
    frames.push({ slug, title, note, view: viewFor(st, 0), tape, frozenAt });

  // 1 Waiting
  add("waiting", "Waiting for players", "Between hands. The chart keeps running, dimmed.", table(H1, n1, null, "waiting", { nextHandAt: T0 + 1000 }), T0 - 2000);
  // 2 Deal
  add("deal", "Deal", "Two cards slide to each seat; yours flip face up.", table(H1, n1, play(H1, 0), "dealing"), T0 + 300);
  // 3 Blinds posted / your turn pre-flop
  add("blinds", "Blinds posted · your turn", "SB 0.5 and BB 1 are in. You act first, left of the big blind.", table(H1, n1, play(H1, 0), "betting", { actionDeadline: T0 + 6000 }), T0 + 1800);
  // 4 Pre-flop, someone else's turn
  add("preflop-other", "Pre-flop · someone else's turn", "Alex raised to 2. Kip is thinking; your bar is dimmed with pre-select boxes.", table(H1, n1, play(H1, 2), "betting", { actionDeadline: T0 + 9000 }), T0 + 6200);
  // 5 Open price locked (window just started, P0 captured)
  const w5 = play(H1, 4, "p0");
  add("open-locked", "Open price locked", "Pre-flop is over. P0 is captured one second later and pinned on the chart.", table(H1, n1, w5, "window", { window: { key: "p1", label: "FLOP", startsAt: T0 + 8000, endsAt: TIMES.p1 } }), TIMES.p0 + 600);
  // 6 Flop window
  add("flop-window", "Flop window", "5 seconds of live chart. Betting is locked; the band glows and counts down.", table(H1, n1, w5, "window", { window: { key: "p1", label: "FLOP", startsAt: T0 + 8000, endsAt: TIMES.p1 } }), TIMES.p1 - 2300);
  // 7 Flop betting
  add("flop-betting", "Flop betting", "FLOP pinned at 150.40. Alex bets, Kip calls; you are facing a bet.", table(H1, n1, play(H1, 6), "betting", { actionDeadline: TIMES.p1 + 9500 }), TIMES.p1 + 5600);
  // 8 Turn window + betting
  add("turn-betting", "Turn betting", "TURN pinned. Alex checked, you bet 2, Alex is on the clock. Kip folded on the flop and is dimmed.", table(H1, n1, play(H1, 11), "betting", { actionDeadline: TIMES.p2 + 7200 }), TIMES.p2 + 3000);
  // 9 River (close) betting
  add("river-betting", "River · close price", "The river capture is the close. The line freezes gold; last betting round.", table(H1, n1, play(H1, 13), "betting", { actionDeadline: TIMES.p3 + 6800 }), TIMES.p3 + 2600);
  // 10 Showdown
  add("showdown", "Showdown", "Remaining cards flip at once. SHORT 4× beats LONG 2×. Kip's cards are never shown.", settled(table(H1, n1, play(H1, 99), "showdown")), TIMES.p3 + 7000);
  // 11 Won without showdown (H2, heads-up bluff)
  const tape2 = tapeFor(H2, 4);
  const h2 = play(H2, 99);
  add("fold-win", "Won without showdown", "You bet SHORT 6× into a rising chart; Juno folds. Your cards stay hidden.", settled(table(H2, n2, h2, "foldWin")), TIMES.p2 + 6000, tape2);
  // 12 Void (H4)
  const tape4 = tapeFor(H4, 5);
  const h4 = voidHand(play(H4, 99, "p0"));
  add("void", "Hand void, everyone refunded", "The flop capture missed its window. Every contribution goes back; no rake; no cards shown.", settled(table(H4, n1, h4, "void")), TIMES.p1 + 2600, tape4);
  // 13 Split pot (H5, 4 seats)
  const tape5 = tapeFor(H5, 6);
  add("split", "Split pot", "SOL closed exactly at the open: every hand scores 0.00% and they split. Odd unit goes left of the button.", settled(table(H5, n5, play(H5, 99), "showdown")), TIMES.p3 + 7000, tape5);

  return frames.map((f, i) => ({ ...f, id: i + 1 }));
}
