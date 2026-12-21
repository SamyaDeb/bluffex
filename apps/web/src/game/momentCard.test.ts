import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { momentArt, momentMetadata } from "./momentCard";
import { MOMENT_IDS } from "./moments";

describe("moment card metadata", () => {
  it("every moment has absolute addresses and a real PNG of its own", () => {
    const seen = new Set<string>();
    for (const m of MOMENT_IDS) {
      const j = momentMetadata(m, "https://play.example.com/");
      expect(j.image).toBe(`https://play.example.com/moment-art/${m}.png`);
      expect(j.properties.files[0].uri).toBe(j.image);
      expect(j.description).toContain("Never sold");
      const png = fs.readFileSync(new URL(`../../public${momentArt(m)}`, import.meta.url));
      expect(png.subarray(1, 4).toString()).toBe("PNG");
      seen.add(png.toString("base64"));
    }
    expect(seen.size).toBe(MOMENT_IDS.length);
  });
});
