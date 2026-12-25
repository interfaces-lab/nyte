import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["test/temp-folder.ts"],
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    expect: { poll: { timeout: 10_000 } },
  },
});
