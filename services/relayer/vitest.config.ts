import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": new URL("../../apps/web/src", import.meta.url).pathname } }, // for the strategy comparison
  test: { environment: "node", include: ["test/**/*.test.ts"] },
});
