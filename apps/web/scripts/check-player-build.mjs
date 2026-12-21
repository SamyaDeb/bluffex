// Runs after `next build`. A player build must hold no trace of the Playwright test hooks.
// A build made with NEXT_PUBLIC_TEST_HOOKS=1 must hold them, which also proves this scan
// can see them. Usage: node scripts/check-player-build.mjs
import fs from "node:fs";
import path from "node:path";

const out = path.join(path.dirname(new URL(import.meta.url).pathname), "..", ".next");
const MARKERS = ["__bluffexTest", "bluffex.test.sessionSeconds"];
const testBuild = process.env.NEXT_PUBLIC_TEST_HOOKS === "1";

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "cache" && e.name !== "dev") yield* files(p);
    } else if (/\.(js|mjs|cjs|html|rsc|json|map)$/.test(e.name)) yield p;
  }
}
if (!fs.existsSync(out)) {
  console.error("check-player-build: no .next folder; run next build first");
  process.exit(1);
}
const hits = new Map(MARKERS.map((m) => [m, 0]));
let scanned = 0;
for (const f of files(out)) {
  const text = fs.readFileSync(f, "utf8");
  scanned++;
  for (const m of MARKERS) if (text.includes(m)) hits.set(m, hits.get(m) + 1);
}
const found = [...hits].filter(([, n]) => n > 0);
if (testBuild) {
  if (!found.some(([m]) => m === "__bluffexTest")) {
    console.error(`check-player-build: a test build without its hooks (${scanned} files scanned); the scan or the alias is broken`);
    process.exit(1);
  }
  console.log(`check-player-build: Playwright build, hooks present as expected (${scanned} files scanned). Never serve this build to players.`);
} else if (found.length) {
  console.error(`check-player-build: FAILED, the player build contains test hooks: ${found.map(([m, n]) => `${m} in ${n} files`).join(", ")}`);
  process.exit(1);
} else console.log(`check-player-build: no test hooks in the player build (${scanned} files scanned)`);
