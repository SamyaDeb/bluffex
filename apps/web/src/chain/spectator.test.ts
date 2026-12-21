// Spectator mode against public Table and Hand bytes recorded on devnet-tee with no login
// (tests/web/spectate.ts): a showdown with the house bots, a hand in which the bots were
// stopped, a fold win and a void hand. The spectator has no wallet and no cards: it may see a
// hole card only once its seat has revealed it, and never a folded or mucked hand.
import { decode, fromBase64, has, seatsOf, STATE, type Hand, type Table } from "@bluffex/protocol";
import { describe, expect, it } from "vitest";
import fixtures from "./fixtures/spectator.json";
import { toTableView } from "./view";

type Snap = { label: string; table: Table; hand: Hand };
const all: Snap[] = Object.entries(fixtures.snapshots as Record<string, { table: string; hand: string }>).map(([label, s]) => ({
  label,
  table: decode("Table", fromBase64(s.table)),
  hand: decode("Hand", fromBase64(s.hand)),
}));
const watch = (s: Snap) => toTableView({ table: s.table, hand: s.hand, me: null, cards: null, offsetMs: 0 });
const of = (prefix: string) => all.filter((s) => s.label.startsWith(prefix + ":"));
const settled = (prefix: string) => {
  const s = of(prefix).find((x) => x.hand.state === STATE.SETTLED && x.hand.lastResult.handNumber === x.hand.handNumber);
  if (!s) throw new Error(`no settled snapshot for ${prefix}`);
  return s;
};

describe("spectator view from recorded public state", () => {
  it("has the hands it needs", () => {
    for (const p of ["showdown", "fold_win", "void"]) expect(of(p).length).toBeGreaterThan(3);
    expect(settled("showdown").hand.lastResult.end).toBe(1);
    expect(settled("fold_win").hand.lastResult.end).toBe(2);
    expect(settled("void").hand.lastResult.end).toBe(3);
  });

  it("no seat, no cards, no actions, in every recorded state", () => {
    for (const s of all) {
      const v = watch(s);
      expect(v.heroSeat, s.label).toBeNull();
      expect(v.heroCards, s.label).toBeNull();
      expect(v.heroLegal, s.label).toBeNull();
      expect(v.seats.every((x) => !x || !x.isHero), s.label).toBe(true);
    }
  });

  it("shows a hole card only for a seat whose reveal is on the chain", () => {
    for (const s of all) {
      const v = watch(s), h = s.hand, done = h.state === STATE.SETTLED && h.lastResult.handNumber === h.handNumber;
      const playing = h.state >= STATE.BETTING && h.state <= STATE.FOLD_WIN;
      for (const seat of v.seats) {
        if (!seat?.revealed) continue;
        const bit = done ? has(h.lastResult.revealed, seat.seat) : playing && has(h.revealed, seat.seat);
        expect(bit, `${s.label} seat ${seat.seat}`).toBe(true);
        expect(seat.revealed, s.label).toEqual(done ? h.lastResult.cards[seat.seat] : h.cards[seat.seat]);
      }
      if (!playing && !done) expect(v.seats.every((x) => !x?.revealed), s.label).toBe(true);
    }
  });

  it("never shows a folded hand", () => {
    for (const s of all) {
      const v = watch(s);
      for (const f of seatsOf(s.hand.folded)) if (s.hand.state >= STATE.BETTING) expect(v.seats[f]?.revealed ?? null, `${s.label} seat ${f}`).toBeNull();
    }
    const fw = settled("fold_win"), v = watch(fw);
    expect(v.result?.kind).toBe("foldWin");
    expect(v.seats.every((x) => !x?.revealed)).toBe(true);
  });

  it("showdown: the revealed seats only; a mucked seat stays hidden", () => {
    const s = settled("showdown"), v = watch(s), r = s.hand.lastResult;
    expect(["showdown", "split"]).toContain(v.result?.kind);
    for (const seat of seatsOf(r.dealtIn)) expect(!!v.seats[seat]?.revealed, `seat ${seat}`).toBe(has(r.revealed, seat));
    expect(seatsOf(r.revealed).length).toBeGreaterThan(0);
  });

  it("void: no cards at all, and everyone gets back what they put in", () => {
    const s = settled("void"), v = watch(s), r = s.hand.lastResult;
    expect(v.result?.kind).toBe("void");
    expect(r.revealed).toBe(0);
    expect(v.seats.every((x) => !x?.revealed)).toBe(true);
    for (const seat of seatsOf(r.dealtIn)) expect(v.seats[seat]?.net).toBe(0);
    expect(v.result?.rake).toBe(0);
  });

  it("follows the whole hand: waiting, betting, price windows, result", () => {
    for (const p of ["showdown", "void"]) {
      const stages = new Set(of(p).map((s) => watch(s).stage));
      for (const st of ["waiting", "betting", "window"]) expect(stages.has(st as never), `${p} ${st}`).toBe(true);
    }
  });
});
