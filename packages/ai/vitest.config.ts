import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { globalSetup: ["../../scripts/test-deadline.mjs"], include: ["test/**/*.test.ts"] },
});
