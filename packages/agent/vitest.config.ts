import { defineConfig } from "vitest/config";

// Each test file starts a real server and worker; under load a test that only
// waits on events can take longer than vitest's 5 s default.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], testTimeout: 30_000 },
});
