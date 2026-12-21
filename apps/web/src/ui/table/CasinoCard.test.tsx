import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CasinoCard } from "./CasinoCard";

const positions = [1, 2, 3, 4, 5, -1, -2, -3, -4, -5];

describe("position card artwork", () => {
  it("matches the deck image order and announces the visible rank", () => {
    positions.forEach((value, i) => {
      const html = renderToStaticMarkup(<CasinoCard value={value} />);
      expect(html).toContain(`background-position-x:${(i + 1) * 10}%`);
      expect(html).toContain(`aria-label="${value > 0 ? "LONG" : "SHORT"} ${Math.abs(value)}×"`);
    });
  });

  it("renders the same back for a hidden value as for an unknown card", () => {
    const hidden = renderToStaticMarkup(<CasinoCard value={null} />);
    expect(hidden).toContain('aria-label="Hidden card"');
    expect(hidden).toContain("ccard-back-classic");
    expect(hidden).not.toContain("ccard-face");
    for (const value of positions) {
      expect(renderToStaticMarkup(<CasinoCard value={value} faceDown />)).toBe(hidden);
    }
  });

  it("preserves equipped backs", () => {
    for (const back of ["solana", "gold"] as const) {
      const html = renderToStaticMarkup(<CasinoCard value={null} back={back} />);
      expect(html).toContain(`ccard-back-${back}`);
      expect(html).not.toContain("ccard-art");
    }
  });
});
