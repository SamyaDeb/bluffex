import { describe, expect, it } from "vitest";
import { boardSourceLabel } from "./boardSource";

describe("boardSourceLabel", () => {
  it("maps each source to its badge", () => {
    expect(boardSourceLabel("simulated").badge).toBe("SIMULATED PRICE");
    expect(boardSourceLabel("practice").badge).toBe("PRACTICE");
    expect(boardSourceLabel("live").badge).toBe("DEVNET");
  });

  it("says the price is simulated, and only live tables mention devnet or show a real balance", () => {
    expect(boardSourceLabel("simulated").priceNote).toBe("Simulated price");
    expect(boardSourceLabel("live").priceNote).toBeNull();
    for (const s of ["simulated", "practice"] as const) {
      const l = boardSourceLabel(s);
      expect(JSON.stringify(l).toLowerCase()).not.toContain("devnet");
      expect(l.practiceChips).toBe(true);
    }
    expect(boardSourceLabel("live").practiceChips).toBe(false);
  });
});
