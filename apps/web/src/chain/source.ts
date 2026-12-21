// The on-chain GameSource (B2). It watches the public Table and Hand, opens only the
// player's own cards, and shows what the program says through the presentation queue. The
// client's own chores (entropy, opening cards, reveal, recording the result) run here; it
// never decides legality, prices, scores or payouts, and shows an action as done only when
// the Hand shows it.
import type { PublicKey } from "@solana/web3.js";
import {
  CardsNotOpenError, clockOffset, decode, decodeFeed, has, isGameError, legalActions, moved, needsCards, type Hand, type OpenedHand, type Per, type Player, readTable, SOL_USD_FEED, STATE, type Table, TableKeys,
} from "@bluffex/protocol";
import type { GameSource } from "@/game/source";
import type { PriceTape } from "@/game/priceTape";
import type { ActionKind, TableView } from "@/game/types";
import { settings } from "./config";
import { Presenter } from "./queue";
import { errorText } from "./scrub";
import { choreFor, toTableView } from "./view";
import type { Account } from "./account";

export type Connection = "connecting" | "ok" | "reconnecting" | "unreachable";
export interface LiveStatus {
  connection: Connection;
  /** The session key's token has run out: one prompt to renew (doc 06). */
  session: "ok" | "expired" | "renewing" | "none";
  pending: ActionKind | null;
  seat: number | null;
  satOut: boolean;
  /** Below the minimum to be dealt in (G24): top up, then sit in. */
  short: boolean;
  /** A seat change or chore under way, by name. */
  busy: string | null;
  error: string | null;
  /** Measured chain time minus this machine's time, ms. */
  offsetMs: number | null;
  commitment: string | null;
}

/** Time kept back from the action clock for sending the action itself. */
const SEND_MS = 1_000;

const EMPTY = (id: bigint): TableView => ({
  id: id.toString(), handNumber: 0, maxSeats: 4, heroSeat: null, seats: [null, null, null, null], button: 0, stage: "waiting", street: "preflop", actor: null, actionDeadline: null, window: null,
  pot: 0, totalPot: 0, prices: { p0: null, p1: null, p2: null, p3: null }, heroCards: null, heroLegal: null, result: null, nextHandAt: null, boardSource: "live",
});

export class OnchainSource implements GameSource {
  readonly keys: TableKeys;
  readonly presenter = new Presenter();
  private table: Table | null = null;
  /** The table as the chain last showed it (public). */
  get chainTable(): Table | null {
    return this.table;
  }
  private hand: Hand | null = null;
  private cards: { hand: bigint; opened: OpenedHand } | null = null;
  private recorded: bigint | null = null;
  private stops: (() => void)[] = [];
  private timers: ReturnType<typeof setInterval>[] = [];
  private listeners = new Set<() => void>();
  private chore = false;
  private pendingFrom: Hand | null = null;
  /** Cash Out: the street the player asked to lock on with their next action (doc 02). */
  private armed: { hand: bigint; street: number } | null = null;
  private lastHeard = Date.now();
  private failures = 0;
  private destroyed = false;
  status: LiveStatus = { connection: "connecting", session: "none", pending: null, seat: null, satOut: false, short: false, busy: null, error: null, offsetMs: null, commitment: null };

  constructor(readonly id: bigint, readonly tape: PriceTape, private account: Account | null, private viewer: Per) {
    this.keys = new TableKeys(id);
    this.presenter.subscribe(() => this.emit());
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  private empty: TableView | null = null;
  /** Stable between changes, as useSyncExternalStore needs. */
  getView = (): TableView => this.presenter.view ?? (this.empty ??= EMPTY(this.id));
  getStatus = () => this.status;
  private emit() {
    for (const f of this.listeners) f();
  }
  private set(s: Partial<LiveStatus>) {
    this.status = { ...this.status, ...s };
    this.emit();
  }
  private get me(): PublicKey | null {
    return this.account?.address ?? null;
  }
  private get player(): Player | null {
    return this.account?.session ? this.account.player(this.id) : null;
  }
  get seat(): number {
    return this.table && this.me ? this.table.seats.findIndex((s) => s.wallet.equals(this.me!)) : -1;
  }

  async start() {
    this.watch(this.account?.session?.per ?? this.viewer);
    this.timers.push(setInterval(() => void this.probe(), 3_000), setInterval(() => void this.tick(), 1_000), setInterval(() => void this.measureClock(), 300_000));
    await Promise.all([this.measureClock(), this.rebuild()]);
  }
  destroy() {
    this.destroyed = true;
    for (const s of this.stops) s();
    for (const t of this.timers) clearInterval(t);
    this.presenter.destroy();
    this.listeners.clear();
  }
  /** Watches Table, Hand and the price feed with one identity's login. */
  private watch(per: Per) {
    for (const s of this.stops) s();
    this.stops = [
      per.watch(this.keys.table, (d) => this.onTable(decode("Table", d))),
      per.watch(this.keys.hand, (d) => this.onHand(decode("Hand", d))),
      per.watch(SOL_USD_FEED, (d) => {
        this.lastHeard = Date.now();
        this.tape.push(Date.now(), Number(decodeFeed(d).price));
      }),
    ];
  }
  private async measureClock() {
    try {
      this.set({ offsetMs: await clockOffset(this.viewer) });
      this.refresh(true);
    } catch {}
  }
  /** Reconnecting: rebuild from Table and Hand, as read now. */
  private async rebuild() {
    const { table, hand } = await readTable(this.account?.session?.per ?? this.viewer, this.keys);
    this.table = table;
    this.onHand(hand, true);
  }

  private onTable(t: Table) {
    this.lastHeard = Date.now();
    this.table = t;
    this.refresh();
  }
  private onHand(h: Hand, jump = false) {
    this.lastHeard = Date.now();
    this.hand = h;
    if (this.pendingFrom && moved(this.pendingFrom, h)) this.settlePending(); // observed on chain
    this.refresh(jump);
    void this.runChore();
  }
  private settlePending() {
    this.pendingFrom = null;
    this.set({ pending: null });
  }

  /** Recomputes the view from the latest program state and hands it to the queue. */
  private refresh(jump = false) {
    const { table: t, hand: h } = this;
    if (!t || !h || this.status.offsetMs === null) return;
    const seat = this.seat, mine = seat >= 0 ? t.seats[seat] : null;
    const opened = this.cards?.hand === h.handNumber ? this.cards.opened : null;
    const armed = !!this.armed && this.armed.hand === h.handNumber && this.armed.street === h.street;
    const view = toTableView({ table: t, hand: h, me: this.me, cards: opened ? opened.cards : null, salt: opened ? opened.salt : null, armed, offsetMs: this.status.offsetMs });
    if (this.status.connection === "unreachable") view.heroLegal = null; // no actions on a view that may be old
    this.status = {
      ...this.status, seat: seat >= 0 ? seat : null, satOut: !!mine?.satOut, short: !!mine && mine.stack < t.limits.minToDeal, commitment: h.state >= STATE.BETTING ? hex(h.commitment) : null,
    };
    if (jump) this.presenter.jump(view);
    else this.presenter.push(view);
    this.emit();
  }

  /** Entropy, opening the player's own cards, reveal and the result: one at a time. */
  private async runChore() {
    const player = this.player, used = this.account?.session, t = this.table, h = this.hand;
    if (this.chore || !player || !t || !h || this.status.session !== "ok") return;
    const chore = choreFor(t, h, this.seat, this.cards?.hand ?? null, this.recorded);
    if (!chore) return;
    this.chore = true;
    const seat = this.seat;
    try {
      if (chore === "entropy") await player.submitEntropy(seat, h);
      if (chore === "open") {
        const opened = await player.openCards(seat, h);
        if (opened) this.keepCards(h, opened);
      }
      if (chore === "reveal" && this.cards) await player.reveal(seat, h, this.cards.opened); // doc 02: the client reveals by itself
      if (chore === "record") {
        this.recorded = h.lastResult.handNumber; // try once; a missing line in the history costs nothing
        await player.recordResult(h);
      }
    } catch (e) {
      this.noteError(e, used);
    } finally {
      this.chore = false;
    }
    if (!this.destroyed) setTimeout(() => void this.runChore(), 50);
  }

  private keepCards(h: Hand, opened: OpenedHand) {
    this.cards = { hand: h.handNumber, opened };
    if (this.status.error === new CardsNotOpenError().message) this.status = { ...this.status, error: null };
    this.refresh(true); // the player's own cards never wait in the queue
  }

  /** Lock (or hold) with the next action on this street. Nothing is sent now: the choice goes
   *  inside the commitment every action carries, so a lock and a hold look the same. */
  setCashOut(on: boolean) {
    const h = this.hand;
    if (!h || (h.street !== 1 && h.street !== 2)) return;
    this.armed = on ? { hand: h.handNumber, street: h.street } : null;
    this.refresh(true);
  }

  async act(kind: ActionKind): Promise<void> {
    const h = this.hand, t = this.table, player = this.player, used = this.account?.session, seat = this.seat;
    if (!h || !t || !player || seat < 0) throw new Error("not seated");
    const legal = legalActions(t, h, seat);
    if (!(kind === "fold" ? legal.fold : kind === "check" ? legal.check : legal[kind] !== null)) throw new Error("not allowed now");
    this.pendingFrom = h;
    this.set({ pending: kind, error: null });
    const mine = () => (this.cards?.hand === h.handNumber ? this.cards.opened : null);
    const lock = this.armed?.hand === h.handNumber && this.armed.street === h.street ? 1 : 0;
    try {
      // Acting right after a reload: open the cards first, or this hand could never be shown.
      if (!mine() && needsCards(h, kind)) {
        const over = () => this.destroyed || !this.hand || moved(h, this.hand);
        const opened = await player.openCardsBy(seat, h, h.deadline * 1000 - (this.status.offsetMs ?? 0) - SEND_MS, () => over() || !!mine());
        if (over()) throw new Error("Not sent: the action clock ran out first.");
        if (opened && !mine()) this.keepCards(h, opened);
      }
      await player.act(h, kind, mine(), lock); // resolves once the Hand shows the action
    } catch (e) {
      this.noteError(e, used);
      throw e;
    } finally {
      if (this.pendingFrom === h) this.settlePending();
    }
  }

  /** `used`: the session the failed call was made with. An old key's late refusal says nothing
   *  about the key that has replaced it, or is about to: it must not bring the prompt back. */
  private noteError(e: unknown, used: unknown) {
    if (isGameError(e, "BadSession")) {
      if (this.status.session !== "renewing" && used === this.account?.session) this.set({ session: "expired" });
      return;
    }
    if (isGameError(e, "WrongState") || isGameError(e, "TooLate")) return; // the table moved on first
    this.set({ error: errorText(e) });
  }

  /** PER reachable? A plain request with no login, so no token is involved. */
  private async probe() {
    let ok = false;
    try {
      const r = await fetch(settings.perRpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot" }), signal: AbortSignal.timeout(2_500) });
      ok = r.ok;
    } catch {}
    if (ok) {
      this.failures = 0;
      if (this.status.connection !== "ok") {
        this.set({ connection: "reconnecting" });
        try {
          if (this.account?.session) await this.account.session.per.renew(); // reopens the watches
          await this.rebuild();
          this.set({ connection: "ok" });
        } catch {
          this.set({ connection: "unreachable" });
        }
      }
    } else if (++this.failures >= 2 && this.status.connection !== "unreachable") {
      this.set({ connection: "unreachable" });
      this.refresh(true);
    }
  }
  private async tick() {
    const s = this.account?.session;
    // Seated with no session at all (its stored key is gone): ask for a new one, as when it ends.
    if (!s) return this.set({ session: this.account && this.seat >= 0 ? "expired" : "none" });
    if (this.status.session !== "renewing") {
      const expired = s.validUntil * 1000 < Date.now() + (this.status.offsetMs ?? 0) + 5_000;
      if (expired !== (this.status.session === "expired")) this.set({ session: expired ? "expired" : "ok" });
      else if (this.status.session === "none") this.set({ session: "ok" });
    }
    // The PER login itself lasts a while; renew it well before it ends.
    const at = s.per.tokenExpiresAt;
    if (at && at - Date.now() < 10 * 60_000) await s.per.renew().catch(() => {});
    void this.runChore();
  }

  // ---------- seat changes, each shown as done only once the table shows it ----------

  private async seatChange(name: string, f: (p: Player, seat: number) => Promise<unknown>) {
    const p = this.player, used = this.account?.session;
    if (!p) throw new Error("no session");
    this.set({ busy: name, error: null });
    try {
      await f(p, this.seat);
    } catch (e) {
      this.noteError(e, used);
      throw e;
    } finally {
      this.set({ busy: null });
    }
  }
  sit = (seat: number) => this.seatChange("sitting", (p) => p.sit(seat));
  /** G23 and G24: a sat-out seat comes back; a short one tops up first. */
  sitIn = () =>
    this.seatChange("sitting in", async (p, seat) => {
      const t = this.table!;
      if (t.seats[seat].stack < t.limits.minToDeal) await p.topUp(seat);
      await p.sitIn(seat);
    });
  topUp = () => this.seatChange("topping up", (p, seat) => p.topUp(seat));
  leave = () => this.seatChange("leaving", (p, seat) => p.leave(seat));

  /** One prompt: a new session key, set on the ledger, the seat and its cards. */
  async renewSession() {
    if (!this.account) return;
    this.set({ session: "renewing", error: null });
    try {
      const s = await this.account.renewSession(this.seat >= 0 ? this.id : null);
      this.watch(s.per);
      await this.rebuild();
      this.set({ session: "ok" });
    } catch (e) {
      this.set({ session: "expired", error: errorText(e) });
    }
  }
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
/** Whether the given wallet is in this hand: for the page's labels only. */
export const dealtIn = (h: Hand, seat: number) => has(h.dealtIn, seat);
