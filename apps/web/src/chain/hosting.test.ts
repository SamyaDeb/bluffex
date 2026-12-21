// The guard before a hosted build: no missing or local service address, no test hooks.
import { describe, expect, it } from "vitest";
import { hostingProblems, isHostedBuild, REQUIRED, REQUIRED_URLS } from "../../scripts/check-hosting-env.mjs";

const good = { ...Object.fromEntries(REQUIRED_URLS.map((n) => [n, "https://api.example.com/x"])), ...Object.fromEntries(REQUIRED.map((n) => [n, "30"])) } as Record<string, string>;

describe("hosted builds", () => {
  it("accepts public https addresses", () => expect(hostingProblems(good)).toEqual([]));
  it("refuses each missing setting, and an empty one", () => {
    for (const n of [...REQUIRED_URLS, ...REQUIRED]) for (const v of [undefined, "", "  "]) expect(hostingProblems({ ...good, [n]: v })).toEqual([`${n} is not set`]);
  });
  it("refuses local, private, plain http and broken addresses", () => {
    for (const v of ["http://127.0.0.1:8787", "http://localhost:3000", "https://localhost", "https://10.0.0.4", "https://192.168.1.2", "https://172.20.0.1", "https://[::1]", "https://faucet.internal", "https://faucet", "http://api.example.com", "api.example.com"])
      expect(hostingProblems({ ...good, NEXT_PUBLIC_FAUCET_URL: v })).toHaveLength(1);
    expect(hostingProblems({ ...good, NEXT_PUBLIC_PER_RPC: "http://127.0.0.1:1" })).toHaveLength(1);
  });
  it("refuses test hooks", () => expect(hostingProblems({ ...good, NEXT_PUBLIC_TEST_HOOKS: "1" })).toHaveLength(1));
  it("knows a hosted build when it sees one", () => {
    expect(isHostedBuild({})).toBe(false);
    for (const n of ["VERCEL", "RAILWAY_ENVIRONMENT_ID", "HOSTED_BUILD"]) expect(isHostedBuild({ [n]: "1" })).toBe(true);
  });
});
