// Writes fixtures/rules-cross-check.json. Run: pnpm --filter web export:rules
import { writeFileSync } from "node:fs";
import { CROSS_CHECK_HANDS, crossCheckFile } from "@/mock/crossCheck";

const file = new URL("../../../fixtures/rules-cross-check.json", import.meta.url);
writeFileSync(file, crossCheckFile());
console.log(`Wrote ${CROSS_CHECK_HANDS} hands to fixtures/rules-cross-check.json`);
