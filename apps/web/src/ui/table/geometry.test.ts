import { describe, expect, it } from "vitest";
import { slotFor } from "./geometry";

/** Opponents' pod x positions, by seat, at a four-seat table. */
const xs = (taken: number[], heroSeat: number | null) => {
  const view = { maxSeats: 4, heroSeat, seats: [0, 1, 2, 3].map((s) => (taken.includes(s) ? {} : null)) };
  return Object.fromEntries(taken.filter((s) => s !== heroSeat).map((s) => [s, slotFor(s, view).pod.x]));
};

describe("slotFor", () => {
  it("puts two opponents on the left and right, whichever seat is empty", () => {
    expect(xs([0, 2, 3], 0)).toEqual({ 2: 250, 3: 1350 });
    expect(xs([0, 1, 3], 0)).toEqual({ 1: 250, 3: 1350 });
    expect(xs([0, 1, 2], 0)).toEqual({ 1: 250, 2: 1350 });
    expect(xs([1, 2, 3], 1)).toEqual({ 2: 250, 3: 1350 });
    expect(xs([0, 1, 2], 2)).toEqual({ 0: 250, 1: 1350 });
  });
  it("puts one opponent across the table and three around it", () => {
    expect(xs([0, 1], 0)).toEqual({ 1: 800 });
    expect(xs([0, 1, 2, 3], 1)).toEqual({ 2: 250, 3: 800, 0: 1350 });
  });
  it("gives a spectator every player, left to right", () => {
    expect(xs([2, 3], null)).toEqual({ 2: 250, 3: 1350 });
    expect(xs([0, 1, 2, 3], null)).toEqual({ 0: 250, 1: 560, 2: 1040, 3: 1350 });
  });
});
