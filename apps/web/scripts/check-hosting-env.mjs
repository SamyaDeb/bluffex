// Runs before `next build`. NEXT_PUBLIC_* values are baked into the page, and config.ts falls
// back to 127.0.0.1 for local work, so a hosted build with a missing address would look fine
// and reach nobody. A build is for hosting when HOSTED_BUILD=1 or a known host builds it.
// Only names are printed. Usage: node scripts/check-hosting-env.mjs
import { pathToFileURL } from "node:url";

/** Must be set to a public https address. */
export const REQUIRED_URLS = ["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_FAUCET_URL", "NEXT_PUBLIC_SPONSOR_URL", "NEXT_PUBLIC_HEALTH_URL", "NEXT_PUBLIC_PROGRESS_URL", "NEXT_PUBLIC_MOMENTS_URL"];
/** Have a public devnet default; if set, they must be public too. */
export const OPTIONAL_URLS = ["NEXT_PUBLIC_SOLANA_RPC", "NEXT_PUBLIC_PER_RPC"];
export const REQUIRED = ["NEXT_PUBLIC_MOMENTS_AUTHORITY", "NEXT_PUBLIC_HOUSE_TABLES"];

export const isHostedBuild = (env) => env.HOSTED_BUILD === "1" || !!env.VERCEL || !!env.RAILWAY_ENVIRONMENT_ID || !!env.NETLIFY || !!env.RENDER || !!env.FLY_APP_NAME;

const LOCAL = /^(localhost|.*\.localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(1[6-9]|2\d|3[01])\..*|\[.*\])$/i;
function urlProblem(value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return "is not a full URL";
  }
  if (LOCAL.test(u.hostname) || !u.hostname.includes(".")) return "points to a local address";
  return u.protocol === "https:" ? null : "is not https";
}

/** Every problem, by name. Empty: fine to build. */
export function hostingProblems(env) {
  const out = [];
  for (const n of [...REQUIRED_URLS, ...REQUIRED]) if (!env[n]?.trim()) out.push(`${n} is not set`);
  for (const n of [...REQUIRED_URLS, ...OPTIONAL_URLS]) {
    const p = env[n]?.trim() && urlProblem(env[n].trim());
    if (p) out.push(`${n} ${p}`);
  }
  if (env.NEXT_PUBLIC_TEST_HOOKS) out.push("NEXT_PUBLIC_TEST_HOOKS is set: test hooks never go into a hosted build");
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (!isHostedBuild(process.env)) console.log("check-hosting-env: a local build, addresses not checked (HOSTED_BUILD=1 checks them)");
  else {
    const problems = hostingProblems(process.env);
    if (problems.length) {
      console.error(`check-hosting-env: FAILED, not building for hosting:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
      process.exit(1);
    }
    console.log("check-hosting-env: every public address is set, https and not local");
  }
}
