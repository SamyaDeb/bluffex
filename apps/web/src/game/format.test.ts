import { describe, expect, it } from "vitest";
import { pointsStr, positionPoints } from "./format";

const P0 = 150_00000000; // $150.00, exponent −8
const bps = (b: number) => P0 + (P0 * b) / 10_000;

describe("positionPoints", () => {
  it("reads +12 for Long 3× on a +4 bp move", () => {
    expect(positionPoints(3, bps(4), P0)).toBeCloseTo(12, 9);
    expect(pointsStr(positionPoints(3, bps(4), P0))).toBe("+12 pts");
  });
  it("is negative when the hand is on the wrong side", () => {
    expect(positionPoints(-4, bps(2.5), P0)).toBeCloseTo(-10, 9);
    expect(pointsStr(positionPoints(-4, bps(2.5), P0))).toBe("−10 pts");
    expect(positionPoints(2, bps(-1.7), P0)).toBeCloseTo(-3.4, 9);
    expect(pointsStr(positionPoints(2, bps(-1.7), P0))).toBe("−3.4 pts");
  });
  it("Short wins on a fall", () => {
    expect(pointsStr(positionPoints(-5, bps(-3), P0))).toBe("+15 pts");
  });
  it("is zero on no move, and always zero for Flat", () => {
    expect(positionPoints(7, P0, P0)).toBe(0);
    expect(pointsStr(positionPoints(7, P0, P0))).toBe("0 pts");
    expect(positionPoints(0, bps(13.6), P0)).toBe(0);
    expect(Object.is(positionPoints(0, bps(-9), P0), -0)).toBe(false);
    expect(pointsStr(positionPoints(0, bps(-9), P0))).toBe("0 pts");
  });
  it("has no value without OPEN or a live price", () => {
    expect(positionPoints(3, bps(4), null)).toBeNull();
    expect(positionPoints(3, null, P0)).toBeNull();
    expect(positionPoints(3, bps(4), 0)).toBeNull();
    expect(pointsStr(null)).toBe("—");
  });
  it("rounds to one decimal under 10 points and whole points above", () => {
    expect(pointsStr(0.04)).toBe("0 pts");
    expect(pointsStr(0.66)).toBe("+0.7 pts");
    expect(pointsStr(9.94)).toBe("+9.9 pts");
    expect(pointsStr(12.6)).toBe("+13 pts");
    expect(pointsStr(-136.2)).toBe("−136 pts");
  });
});
