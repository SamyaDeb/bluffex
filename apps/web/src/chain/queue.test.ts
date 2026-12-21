import { PublicKey } from "@solana/web3.js";
import { decode, fromBase64 } from "@bluffex/protocol";
import { describe, expect, it } from "vitest";
import { DWELL } from "@/ui/motion";
import type { TableView } from "@/game/types";
import fixtures from "./fixtures/hands.json";
import { dwellOf, isHeroTurn, Presenter } from "./queue";
import { toTableView } from "./view";

const snaps = fixtures.snapshots as Record<string, { table: string; hand: string; hero: string }>;
const v = (label: string): TableView => {
  const s = snaps[label];
  return toTableView({ table: decode("Table", fromBase64(s.table)), hand: decode("Hand", fromBase64(s.hand)), me: new PublicKey(s.hero), cards: [2, -1], offsetMs: 0 });
};
function fakeClock() {
  let now = 0, jobs: { at: number; f: () => void }[] = [];
  return {
    now: () => now,
    later: (ms: number, f: () => void) => (jobs.push({ at: now + ms, f }), jobs.at(-1)),
    cancel: (j: unknown) => void (jobs = jobs.filter((x) => x !== j)),
    advance(ms: number) {
      now += ms;
      for (let due = jobs.filter((j) => j.at <= now); due.length; due = jobs.filter((j) => j.at <= now)) {
        jobs = jobs.filter((j) => !due.includes(j));
        due.forEach((j) => j.f());
      }
    },
  };
}

describe("presentation queue", () => {
  it("holds each state for its DWELL", () => {
    const c = fakeClock(), q = new Presenter(c), shown: TableView[] = [];
    q.subscribe(() => shown.push(q.view!));
    q.push(v("seeding"));
    q.push(v("betting-other-turn")); // the deal: held DWELL.deal
    expect(dwellOf(v("seeding"), v("betting-other-turn"))).toBe(DWELL.deal);
    q.push(v("capture-p0"));
    expect(q.view!.stage).toBe("betting");
    c.advance(DWELL.deal - 1);
    expect(q.view!.stage).toBe("betting");
    c.advance(1);
    expect(q.view!.stage).toBe("window");
    expect(shown.map((x) => x.stage)).toEqual(["waiting", "betting", "window"]);
  });
  it("skips ahead when it falls more than one state behind the chain", () => {
    const c = fakeClock(), q = new Presenter(c);
    q.push(v("seeding"));
    q.push(v("betting-preflop"));
    q.push(v("capture-p0"));
    q.push(v("capture-p1"));
    q.push(v("betting-flop"));
    expect(q.behind).toBe(1);
    expect(q.skipped).toBe(2);
    c.advance(DWELL.deal);
    expect(q.view!.street).toBe("flop");
  });
  it("never stands between the player and their own turn", () => {
    const c = fakeClock(), q = new Presenter(c);
    q.push(v("seeding"));
    q.push(v("betting-other-turn"));
    q.push(v("capture-p0"));
    const mine = v("betting-my-turn");
    expect(isHeroTurn(mine)).toBe(true);
    q.push(mine); // no time passes
    expect(q.view).toBe(mine);
    expect(q.behind).toBe(0);
  });
  it("results are held long enough to read", () => {
    expect(dwellOf(v("betting-river"), v("settled-showdown"))).toBe(DWELL.showdown);
    expect(dwellOf(v("betting-flop"), v("settled-fold_win"))).toBe(DWELL.settle);
    expect(dwellOf(null, v("seeding"))).toBe(0);
  });
});
