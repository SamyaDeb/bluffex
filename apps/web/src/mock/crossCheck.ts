// Plays random hands through the TypeScript rules and records the state after every
// step. The Rust rules replay the same file and must match (doc 14, Phase 1).
// Regenerate the file with: pnpm --filter web export:rules
import type { ActionKind, Card, PriceKey } from "@/game/types";
import {
  DEFAULT_CONFIG,
  activeSeats,
  earliestLock,
  applyAction,
  capturePrice,
  legalActions,
  nextCapture,
  settle,
  startHand,
  voidHand,
  type HandState,
} from "./rules";

export const CROSS_CHECK_HANDS = 2000;
const SEED = 0x5eed;
/** Reveals use their own stream, so they do not change how the hands are dealt and played. */
const REVEAL_SEED = 0x5e7;
/** Cash Out choices use a third stream, for the same reason. */
const LOCK_SEED = 0x10c4;

/** Every set of 2 to 4 seats, including non-contiguous ones. */
const SEAT_SETS = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3], [0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3], [0, 1, 2, 3]];
const PRICE_KEYS: PriceKey[] = ["p0", "p1", "p2", "p3"];

/** mulberry32: small, seeded and the same on every machine. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Everything the two implementations must agree on after a step. */
function snapshot(h: HandState) {
  const perSeat = (f: (seat: number) => number) => [0, 1, 2, 3].map((s) => (h.players[s] ? f(s) : 0));
  const legal = h.actor === null ? null : legalActions(h, h.actor);
  return {
    phase: h.phase,
    street: h.street,
    actor: h.actor,
    currentBet: h.currentBet,
    bets: h.betsThisRound,
    hand: perSeat((s) => h.players[s].committedHand),
    round: perSeat((s) => h.players[s].committedRound),
    folded: h.seats.filter((s) => h.players[s].folded),
    legal: legal && [legal.fold, legal.check, legal.call, legal.bet, legal.raise],
    nextCapture: nextCapture(h),
  };
}

function playHand(index: number, rand: () => number, randReveal: () => number, randLock: () => number) {
  const int = (n: number) => Math.floor(rand() * n);
  const seats = SEAT_SETS[index % SEAT_SETS.length];
  const button = seats[int(seats.length)];
  const stacks = [0, 1, 2, 3].map((s) => (seats.includes(s) ? DEFAULT_CONFIG.minToDeal + int(20_000_000) : 0));

  const deck: Card[] = [];
  for (let v = 1; v <= 5; v++) deck.push(v, v, -v, -v);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = int(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const cards = Object.fromEntries(seats.map((s, i) => [s, [deck[2 * i], deck[2 * i + 1]] as [Card, Card]]));

  // A third of the hands miss a capture, spread evenly over P0 to P3.
  const missed = index % 3 === 0 ? PRICE_KEYS[Math.floor(index / 3) % 4] : null;
  // Few folds so most hands reach later streets; some hands are raised hard.
  const foldRate = [0.02, 0.08, 0.25][int(3)];
  const raiseRate = [0.15, 0.4, 0.9][int(3)];
  const flatClose = rand() < 0.15;

  let h = startHand(DEFAULT_CONFIG, seats, button);
  const start = snapshot(h);
  const steps: object[] = [];
  let price = 10_000_000_000 + int(10_000_000_000);
  // Latest Cash Out choice per seat on the flop and the turn. Locks break ties, so hands that
  // close flat (where every revealed score is 0 and ties, with their odd units, come from)
  // keep none; in the rest, a quarter have none and the others lock often.
  const choices: Record<number, [boolean, boolean]> = Object.fromEntries(seats.map((s) => [s, [false, false]]));
  const lockRate = flatClose ? 0 : [0, 0.3, 0.6, 0.6][Math.floor(randLock() * 4)];
  while (h.phase === "betting" || h.phase === "capture") {
    const key = nextCapture(h);
    if (key) {
      if (key === missed) {
        h = voidHand(h);
        steps.push({ do: "void", after: snapshot(h) });
        continue;
      }
      price = key === "p3" && flatClose ? h.prices.p0! : price + int(60_000_000) - 30_000_000;
      h = capturePrice(h, key, price);
      steps.push({ do: "capture", key, price, after: snapshot(h) });
      continue;
    }
    const seat = h.actor!;
    const legal = legalActions(h, seat);
    const timeout = rand() < 0.04;
    const raise: ActionKind | null = legal.raise !== null ? "raise" : legal.bet !== null ? "bet" : null;
    const passive: ActionKind = legal.check ? "check" : "call";
    const action: ActionKind = timeout
      ? legal.check ? "check" : "fold"
      : rand() < foldRate ? "fold" : raise && rand() < raiseRate ? raise : passive;
    // The clock's action carries no commitment and counts as hold.
    const street = h.street === "flop" ? 0 : h.street === "turn" ? 1 : null;
    const lock = street !== null && !timeout && randLock() < lockRate;
    if (street !== null) choices[seat][street] = lock;
    const r = applyAction(h, seat, action, { timeout });
    h = r.state;
    steps.push({ do: timeout ? "timeout" : action, seat, add: r.add, ...(lock ? { lock: true } : {}), after: snapshot(h) });
  }

  // Some players do not reveal at showdown; in some hands nobody does.
  const nobody = randReveal() < 0.1;
  const mucked = h.phase === "showdown" ? activeSeats(h).filter(() => randReveal() < 0.25 || nobody) : [];
  const locks = Object.fromEntries(seats.map((x) => [x, earliestLock(choices[x])]));
  const s = settle(h, Object.fromEntries(Object.entries(cards).filter(([seat]) => !mucked.includes(Number(seat)))), locks);
  return {
    seats,
    button,
    sb: h.sbSeat,
    bb: h.bbSeat,
    stacks,
    cards,
    mucked,
    start,
    steps,
    end: {
      kind: s.end,
      active: activeSeats(h),
      uncalled: h.uncalled,
      contributions: s.contributions,
      pot: s.pot,
      rake: s.rake,
      scores: s.scores,
      revealed: s.revealedSeats,
      winners: s.winners,
      payouts: s.payouts,
      refunds: s.refunds,
      net: s.net,
      oddUnitTo: s.oddUnitTo,
      locks: s.locks,
    },
  };
}

/** The file's exact text: one hand per line, the same every time. */
export function crossCheckFile(): string {
  const rand = prng(SEED);
  const randReveal = prng(REVEAL_SEED);
  const randLock = prng(LOCK_SEED);
  const hands = Array.from({ length: CROSS_CHECK_HANDS }, (_, i) => JSON.stringify(playHand(i, rand, randReveal, randLock)));
  return `{"regenerate":"pnpm --filter web export:rules","hands":[\n${hands.join(",\n")}\n]}\n`;
}
