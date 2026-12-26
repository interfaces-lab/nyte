import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["../../scripts/test-deadline.mjs", "test/temp-folder.ts"],
    include: ["test/**/*.test.ts", "test/**/*.test.mjs"],
  },
});
