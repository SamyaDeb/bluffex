import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { crossCheckFile } from "./crossCheck";

it("fixtures/rules-cross-check.json matches the current rules (else: pnpm --filter web export:rules)", () => {
  const saved = readFileSync(new URL("../../../../fixtures/rules-cross-check.json", import.meta.url), "utf8");
  // Compare as a boolean: a diff of this file would be unreadable.
  expect(saved === crossCheckFile()).toBe(true);
});
