import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["test/temp-folder.ts"],
    include: ["test/**/*.test.ts", "test/**/*.test.mjs"],
  },
});
