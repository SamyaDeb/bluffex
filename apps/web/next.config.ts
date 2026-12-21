import type { NextConfig } from "next";

// Test hooks exist only in the build made for Playwright (NEXT_PUBLIC_TEST_HOOKS=1). Every
// other build gets the empty module, and `pnpm build` then checks the output for any trace
// of the hooks (scripts/check-player-build.mjs).
const testBuild = process.env.NEXT_PUBLIC_TEST_HOOKS === "1";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Wallets and explorers read a moment card's metadata and picture from their own pages.
  headers: async () => ["/moments/:file", "/moment-art/:file"].map((source) => ({ source, headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] })),
  // The landing page is a static page of its own (public/landing), apart from the app and its styles.
  rewrites: async () => [{ source: "/", destination: "/landing/index.html" }],
  turbopack: {
    resolveAlias: {
      "@test-hooks": testBuild ? "./src/testing/hooks.ts" : "./src/testing/none.ts",
    },
  },
};

export default nextConfig;
