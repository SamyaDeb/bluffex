// Dev-only timed table that follows doc 02 / doc 03 timing: 6 s actions, P0 one
// second after pre-flop closes, P1–P3 six seconds after each betting round closes.
// It drives the design prototype through the same view model the on-chain source
// will produce later.
import { botDecide, botLock } from "./bots";
import {
  DEFAULT_CONFIG,
  applyAction,
  earliestLock,
  capturePrice,
  legalActions,
  settle,
  startHand,
  voidHand,
  type Config,
} from "./rules";
import { emptyTable, viewFor, type TableState } from "./table";
import type { PriceTape } from "@/game/priceTape";
import { clockwiseFrom } from "@/game/table";
import type { GameSource } from "@/game/source";
import type { ActionKind, Card, PriceKey, TableView } from "@/game/types";

export interface ScriptedDeal {
  cards: Record<number, [Card, Card]>;
  button: number;
}

export interface EngineOptions {
  tape: PriceTape;
  seats?: number;
  heroName?: string;
  botNames?: string[];
  boardSource?: TableView["boardSource"];
  config?: Config;
  actionMs?: number;
  /** Fixed deals in order (tutorial). */
  script?: ScriptedDeal[];
  /** Bot actions override for scripted hands: seat → action list consumed in order. */
  botScript?: Record<number, ActionKind[]>;
  /** Pause before the first hand. */
  firstHandDelayMs?: number;
  /** Tutorial: the hero has no action clock and never times out. */
  noHeroClock?: boolean;
  /** Tutorial: play one hand and stop at its result. */
  oneHand?: boolean;
  /** Randomness for latency, bot timing, bot choices and the shuffle. Tests pass a seeded
   *  generator so a run is repeatable; the default is Math.random plus a crypto shuffle. */
  rand?: () => number;
}

const LABELS = { p1: "FLOP", p2: "TURN", p3: "RIVER" } as const;

function shuffledDeck(rand?: () => number): Card[] {
  const deck: Card[] = [];
  for (let v = 1; v <= 5; v++) deck.push(v, v, -v, -v);
  const r = new Uint32Array(deck.length);
  if (rand) r.forEach((_, i) => (r[i] = Math.floor(rand() * 2 ** 32)));
  else crypto.getRandomValues(r);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = r[i] % (i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export class MockEngine implements GameSource {
  readonly heroSeat = 0;
  private state: TableState;
  private view: TableView;
  private listeners = new Set<() => void>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private actorTimers: ReturnType<typeof setTimeout>[] = [];
  private bluffed = new Set<number>();
  /** Bot Cash Out choices this hand, per seat and street ("seat:k"). */
  private botLocks = new Map<string, boolean>();
  private heroTimedOut = false;
  private missNext = false;
  private scriptIdx = 0;
  private botScript: Record<number, ActionKind[]>;
  private config: Config;
  private actionMs: number;
  private held = false;
  private heldBot: number | null = null;
  private rand: () => number;

  constructor(private opts: EngineOptions) {
    this.config = opts.config ?? DEFAULT_CONFIG;
    this.actionMs = opts.actionMs ?? 6000;
    this.rand = opts.rand ?? Math.random;
    this.botScript = structuredClone(opts.botScript ?? {});
    const n = opts.seats ?? 3;
    this.state = emptyTable("practice", n, opts.boardSource ?? "simulated");
    const names = opts.botNames ?? ["Kip", "Juno", "Remy"];
    this.state.seats[0] = { seat: 0, name: opts.heroName ?? "You", isBot: false, stack: this.config.stack, sittingOut: false, timeouts: 0 };
    for (let i = 1; i < n; i++) {
      this.state.seats[i] = { seat: i, name: names[(i - 1) % names.length], isBot: true, stack: this.config.stack, sittingOut: false, timeouts: 0 };
    }
    this.state.button = opts.script?.[0]?.button ?? n - 1;
    this.view = viewFor(this.state, this.heroSeat);
  }

  // ---------- public API (mirrors the future GameSource) ----------

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getView = () => this.view;

  start() {
    const at = Date.now() + (this.opts.firstHandDelayMs ?? 2500);
    this.state.nextHandAt = at;
    this.emit();
    this.later(at - Date.now(), () => this.beginHand());
  }

  destroy() {
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.clearActor();
  }

  /** Hero action, applied after simulated network latency. */
  act(kind: ActionKind): Promise<void> {
    const h = this.state.hand;
    if (!h || this.state.stage !== "betting" || h.actor !== this.heroSeat) return Promise.reject(new Error("not your turn"));
    const legal = legalActions(h, this.heroSeat);
    const ok = kind === "fold" ? legal.fold : kind === "check" ? legal.check : legal[kind] !== null;
    if (!ok) return Promise.reject(new Error("illegal action"));
    return new Promise((resolve) => {
      this.later(140 + this.rand() * 160, () => {
        if (this.state.hand === h && h.actor === this.heroSeat) {
          this.heroTimedOut = false;
          this.doAction(this.heroSeat, kind, false);
        }
        resolve();
      });
    });
  }

  sitBackIn() {
    const s = this.state.seats[this.heroSeat];
    if (s) {
      s.sittingOut = false;
      s.timeouts = 0;
      this.emit();
    }
  }

  /** Tutorial: bots wait while the player reads. A bot due to act acts once released. */
  holdBots(on: boolean) {
    this.held = on;
    if (!on && this.heldBot !== null) {
      const seat = this.heldBot;
      this.heldBot = null;
      this.later(500, () => this.botAct(seat));
    }
  }

  /** Cash Out (doc 02): lock with the hero's next action on this street, or hold. Applied
   *  only with an action, like the on-chain commitment. */
  setCashOut(on: boolean) {
    const h = this.state.hand;
    if (!h || this.state.stage !== "betting" || (h.street !== "flop" && h.street !== "turn")) return;
    if (!h.players[this.heroSeat] || h.players[this.heroSeat].folded) return;
    this.state.armed = on ? h.street : null;
    this.emit();
  }

  /** Demo control: make the next price capture miss so the hand is void. */
  missNextCapture() {
    this.missNext = true;
  }

  // ---------- internals ----------

  private later(ms: number, fn: () => void) {
    const id = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, Math.max(0, ms));
    this.timers.add(id);
    return id;
  }

  private emit() {
    this.view = viewFor(this.state, this.heroSeat);
    this.listeners.forEach((l) => l());
  }

  private clearActor() {
    this.actorTimers.forEach(clearTimeout);
    this.actorTimers = [];
  }

  private beginHand() {
    const st = this.state;
    for (const s of st.seats) if (s && !s.isBot && s.stack < this.config.minToDeal) s.stack = this.config.stack;
    for (const s of st.seats) if (s && s.isBot && s.stack < this.config.minToDeal) s.stack = this.config.stack;
    const eligible = st.seats.filter((s): s is NonNullable<typeof s> => !!s && !s.sittingOut).map((s) => s.seat);
    if (eligible.length < 2) {
      st.stage = "waiting";
      st.nextHandAt = Date.now() + 3000;
      this.emit();
      this.later(3000, () => this.beginHand());
      return;
    }
    const scripted = this.opts.script?.[this.scriptIdx];
    st.button = scripted ? scripted.button : clockwiseFrom(eligible, st.button)[0];
    st.handNumber += 1;
    st.hand = startHand(this.config, eligible, st.button);
    st.cards = {};
    if (scripted) {
      this.scriptIdx += 1;
      for (const s of eligible) st.cards[s] = scripted.cards[s];
    } else {
      const deck = shuffledDeck(this.opts.rand);
      const order = clockwiseFrom(eligible, st.button);
      order.forEach((s, i) => (st.cards[s] = [deck[i], deck[i + order.length]]));
    }
    st.priceTimes = { p0: null, p1: null, p2: null, p3: null };
    st.settlement = null;
    st.uncalled = null;
    st.window = null;
    st.nextHandAt = null;
    st.stage = "dealing";
    st.choices = Object.fromEntries(eligible.map((s) => [s, [false, false]]));
    st.armed = null;
    this.botLocks.clear();
    this.bluffed.clear();
    this.emit();
    this.later(1300, () => {
      st.stage = "betting";
      this.scheduleActor();
    });
  }

  private scheduleActor() {
    const st = this.state;
    const h = st.hand!;
    this.clearActor();
    const seat = h.actor!;
    const info = st.seats[seat]!;
    const clock = !(this.opts.noHeroClock && seat === this.heroSeat);
    st.actionDeadline = clock ? Date.now() + this.actionMs : null;
    this.emit();
    if (info.isBot) {
      const delay = 1000 + this.rand() * 1400;
      this.actorTimers.push(setTimeout(() => this.botAct(seat), delay));
    }
    if (!clock) return;
    this.actorTimers.push(
      setTimeout(() => {
        const cur = st.hand;
        if (!cur || cur.actor !== seat || st.stage !== "betting") return;
        if (this.held && seat !== this.heroSeat) return void (this.heldBot = seat);
        const l = legalActions(cur, seat);
        if (seat === this.heroSeat) {
          const s = st.seats[seat]!;
          s.timeouts = this.heroTimedOut ? s.timeouts + 1 : 1;
          this.heroTimedOut = true;
        }
        this.doAction(seat, l.check ? "check" : "fold", true);
      }, this.actionMs),
    );
  }

  private botAct(seat: number) {
    const st = this.state;
    const h = st.hand;
    if (!h || h.actor !== seat || st.stage !== "betting") return;
    if (this.held) {
      this.heldBot = seat;
      return;
    }
    const legal = legalActions(h, seat);
    const scripted = this.botScript[seat]?.shift();
    let action: ActionKind;
    if (scripted && (scripted === "fold" || scripted === "check" ? legal[scripted] : legal[scripted] !== null)) {
      action = scripted;
    } else {
      const c = st.choices[seat] ?? [false, false];
      const lockedAt = c[0] ? h.prices.p1 : c[1] ? h.prices.p2 : null;
      const d = botDecide({
        cards: st.cards[seat],
        legal,
        p0: h.prices.p0,
        livePrice: this.opts.tape.last()?.price ?? null,
        bluffedThisHand: this.bluffed.has(seat),
        rand: this.rand,
        lockedPrice: lockedAt ?? this.botLockPrice(seat),
        street: ["preflop", "flop", "turn", "river"].indexOf(h.street),
      });
      if (d.bluff) this.bluffed.add(seat);
      action = d.action;
    }
    this.doAction(seat, action, false);
  }

  /** A bot's Cash Out choice on this street, decided once from its own cards and public prices. */
  private botChoice(seat: number): boolean {
    const h = this.state.hand!;
    const k = h.street === "flop" ? 0 : 1, key = `${seat}:${k}`;
    if (!this.botLocks.has(key)) {
      if (this.opts.botScript?.[seat]) return false; // a scripted bot (the tutorial) always holds
      const price = k === 0 ? h.prices.p1 : h.prices.p2;
      this.botLocks.set(key, botLock({ cards: this.state.cards[seat], street: k + 1, p0: h.prices.p0, price, rand: this.rand }));
    }
    return this.botLocks.get(key)!;
  }
  /** The price a bot is about to lock at with this action, if it plans to. */
  private botLockPrice(seat: number): number | null {
    const h = this.state.hand!;
    if (h.street !== "flop" && h.street !== "turn") return null;
    return this.botChoice(seat) ? (h.street === "flop" ? h.prices.p1 : h.prices.p2) : null;
  }

  private doAction(seat: number, kind: ActionKind, timeout: boolean) {
    const st = this.state;
    this.clearActor();
    const street = st.hand!.street;
    if (street === "flop" || street === "turn") {
      // Every action carries a choice; the clock's counts as hold and replaces this street's.
      const info = st.seats[seat]!;
      const lock = timeout ? false : seat === this.heroSeat ? st.armed === street : info.isBot ? this.botChoice(seat) : false;
      (st.choices[seat] ??= [false, false])[street === "flop" ? 0 : 1] = lock;
    }
    st.hand = applyAction(st.hand!, seat, kind, { timeout }).state;
    st.actionDeadline = null;
    const h = st.hand;
    if (h.phase === "betting") {
      this.emit();
      this.scheduleActor();
    } else if (h.phase === "capture") {
      this.openWindow();
    } else {
      this.finish();
    }
  }

  private openWindow() {
    const st = this.state;
    const h = st.hand!;
    const now = Date.now();
    const base = Math.floor(now / 1000);
    st.stage = "window";
    const next: PriceKey = h.street === "preflop" ? "p1" : h.street === "flop" ? "p2" : "p3";
    const target = (base + 6) * 1000;
    st.window = { key: next, label: LABELS[next as keyof typeof LABELS], startsAt: now, endsAt: target };
    this.emit();
    if (h.street === "preflop") {
      const t0 = (base + 1) * 1000;
      this.later(t0 - now + 40, () => this.capture("p0", t0));
    }
    this.later(target - now + 40, () => this.capture(next, target));
  }

  private capture(key: PriceKey, targetMs: number) {
    const st = this.state;
    if (!st.hand || st.stage !== "window") return;
    if (this.missNext && key !== "p0") {
      this.missNext = false;
      // No valid capture by target + 2 → anyone may void.
      this.later(2000, () => {
        st.hand = voidHand(st.hand!);
        st.window = null;
        this.finish();
      });
      return;
    }
    const tick = this.opts.tape.at(targetMs + 40) ?? this.opts.tape.last();
    if (!tick) return;
    st.hand = capturePrice(st.hand, key, tick.price);
    st.priceTimes[key] = targetMs;
    if (key === "p0") {
      this.emit();
      return;
    }
    st.window = null;
    st.stage = "betting";
    this.scheduleActor();
  }

  private finish() {
    const st = this.state;
    const h = st.hand!;
    this.clearActor();
    const locks = Object.fromEntries(h.seats.map((s) => [s, earliestLock(st.choices[s] ?? [false, false])]));
    const result = settle(h, st.cards, locks);
    st.settlement = result;
    st.uncalled = h.uncalled;
    st.window = null;
    st.actionDeadline = null;
    st.stage = result.end;
    for (const s of h.seats) {
      const info = st.seats[s]!;
      info.stack = info.stack + result.net[s];
    }
    const hero = st.seats[this.heroSeat];
    if (hero && hero.timeouts >= 2) hero.sittingOut = true;
    this.emit();
    if (this.opts.oneHand) return;
    const hold = st.stage === "showdown" ? 5200 : 3600;
    this.later(hold, () => {
      st.stage = "waiting";
      st.hand = null;
      st.cards = {};
      st.settlement = null;
      st.uncalled = null;
      st.nextHandAt = Date.now() + 3000;
      this.emit();
      this.later(3000, () => this.beginHand());
    });
  }
}
