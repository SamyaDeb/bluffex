// View model the table UI renders. It mirrors the public `Table` / `Hand` accounts
// (doc 07) plus the viewer's own `HoleCards`. Other seats' cards appear only when
// revealed at showdown; folded hands never appear.

export type Street = "preflop" | "flop" | "turn" | "river";
export type ActionKind = "fold" | "check" | "call" | "bet" | "raise";
export type PriceKey = "p0" | "p1" | "p2" | "p3";

/** Signed leverage: +1..+5 Long, -1..-5 Short. */
export type Card = number;

export interface LastAction {
  kind: ActionKind | "sb" | "bb" | "timeout-check" | "timeout-fold";
  /** For bet/raise: the round total after the action. For call: the amount added. */
  amount: number;
}

export type SeatStatus = "active" | "folded" | "sittingOut" | "waiting";

/** Public progression shown on a pod (from the progress service). Bots have none. */
export interface SeatMeta {
  level: number;
  progress: number; // 0..1 into the level
  streak: number; // current win streak at this table
}

export interface SeatView {
  seat: number;
  name: string;
  isBot: boolean;
  isHero: boolean;
  /** Stack behind, base units (excludes chips committed this hand). */
  stack: number;
  status: SeatStatus;
  inHand: boolean;
  /** Chips in front of the seat this betting round. */
  bet: number;
  last: LastAction | null;
  isActor: boolean;
  blind: "SB" | "BB" | null;
  revealed: [Card, Card] | null;
  /** Showdown score as % of P0 × leverage, e.g. 0.53 means +0.53%. */
  scorePct: number | null;
  isWinner: boolean;
  payout: number;
  net: number | null;
  disconnected?: boolean;
  meta?: SeatMeta;
  /** Cash Out street, public only for a seat that revealed at showdown (doc 02). Never set for
   *  a folded or mucked seat, or before the reveal. */
  cashedOut?: "flop" | "turn" | null;
}

/** The viewer's own Cash Out state (doc 02, "Cash Out"). Only the hero's client has it: it is
 *  read back from the public commitments with the hero's private salt. */
export interface HeroCashOut {
  /** The street a lock can be sent on now (flop or turn betting, hero still in); else null. */
  street: "flop" | "turn" | null;
  /** The price a lock on this street takes: P1 on the flop, P2 on the turn. */
  price: number | null;
  /** The player asked to lock with their next action this street. */
  armed: boolean;
  /** Seen on-chain: the earliest street locked, and its price. */
  locked: { street: "flop" | "turn"; price: number } | null;
}

export interface CapturedPrice {
  price: number; // integer, exponent −8
  at: number; // ms, when captured (publish second)
}

export type TableStage = "waiting" | "dealing" | "betting" | "window" | "showdown" | "foldWin" | "void";

export interface WindowView {
  key: PriceKey;
  label: "OPEN" | "FLOP" | "TURN" | "RIVER";
  startsAt: number;
  endsAt: number;
}

export interface LegalActions {
  fold: boolean;
  check: boolean;
  call: number | null; // amount to add
  bet: number | null; // round total after betting
  raise: number | null; // round total after raising ("Raise to n")
}

export interface ResultView {
  kind: "showdown" | "foldWin" | "void" | "split";
  winners: number[];
  payouts: Record<number, number>;
  refunds: Record<number, number>;
  rake: number;
  pot: number;
  uncalled: { seat: number; amount: number } | null;
}

export interface TableView {
  id: string;
  handNumber: number;
  maxSeats: number;
  heroSeat: number | null;
  seats: (SeatView | null)[];
  button: number;
  stage: TableStage;
  street: Street;
  actor: number | null;
  actionDeadline: number | null;
  window: WindowView | null;
  /** Chips already swept into the middle. */
  pot: number;
  totalPot: number;
  prices: Record<PriceKey, CapturedPrice | null>;
  heroCards: [Card, Card] | null;
  heroLegal: LegalActions | null;
  result: ResultView | null;
  nextHandAt: number | null;
  /** Practice tables run on a simulated or scripted board. */
  boardSource: "live" | "simulated" | "practice";
  /** The big blind in base units, for win tiers in big blinds (default 1 test USDC). */
  bigBlind?: number;
  /** The viewer's own Cash Out; null for spectators, before the deal and after a fold. */
  heroCashOut?: HeroCashOut | null;
}
