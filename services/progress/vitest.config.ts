import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": new URL("../../apps/web/src", import.meta.url).pathname } }, // the shared XP rules
  test: { environment: "node", include: ["test/**/*.test.ts"] },
});
