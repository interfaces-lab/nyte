import { defineConfig } from "vitest/config";

// WARNING: Each test file starts a real server and worker, and under load a test that only waits on events outlasts vitest's 5 s default.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], testTimeout: 30_000 },
});
