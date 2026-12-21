import { describe, expect, it } from "vitest";
import { cardBackOf, tableThemeOf } from "./cosmetics";
import { COSMETICS, isEquippable } from "./progression";

const ids = (slot: string) => COSMETICS.filter((c) => c.slot === slot).map((c) => c.id);

describe("cosmetics", () => {
  it("every card back and theme has its own look at the table", () => {
    expect(new Set(ids("back").map(cardBackOf)).size).toBe(3);
    expect(new Set(ids("theme").map(tableThemeOf)).size).toBe(3);
  });

  it("missing or unknown ids use the default look", () => {
    expect(cardBackOf(undefined)).toBe("classic");
    expect(cardBackOf("toString")).toBe("classic");
    expect(tableThemeOf("theme-removed")).toBe("emerald");
  });

  it("only backs and themes can be equipped; win effects and frames are coming soon", () => {
    for (const c of COSMETICS) expect(isEquippable(c), c.id).toBe(c.slot === "back" || c.slot === "theme");
  });

  it("cosmetic ids are unchanged, so saved progress still loads", () => {
    expect(COSMETICS.map((c) => c.id)).toEqual([
      "back-classic",
      "back-solana",
      "back-gold",
      "theme-indigo",
      "theme-sunset",
      "theme-matrix",
      "fx-coins",
      "fx-laser",
      "frame-sol",
    ]);
  });
});
