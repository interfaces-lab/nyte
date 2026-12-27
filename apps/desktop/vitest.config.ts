import { globSync } from "node:fs";
import { resolve } from "node:path";
import { stylex } from "@nyte-ai/ui/stylex";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defaultServerConditions } from "vite";
import { configDefaults, defineConfig } from "vitest/config";

const FAKE_ELECTRON_TESTS = ["src/main/**/*.leaks.test.ts", "src/main/**/*.electron.test.ts"];

const FAKE_ELECTRON = resolve(import.meta.dirname, "test/fake-electron.ts");

const RENDERER_TESTS = globSync("src/**/*.browser-test.tsx", { cwd: import.meta.dirname }).map(
  (fixture) => fixture.replace(/\.browser-test\.tsx$/u, ".test.ts"),
);

export default defineConfig({
  plugins: [stylex.rollup({ devMode: "css-only" }), react({ compiler: true })],
  resolve: {
    conditions: ["nyte-source", ...defaultClientConditions],
  },
  ssr: {
    resolve: { conditions: ["nyte-source", ...defaultServerConditions] },
  },
  test: {
    execArgv: ["--expose-gc"],
    globalSetup: ["../../scripts/test-deadline.mjs"],
    silent: "passed-only",
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          isolate: false,
          // WARNING: without this a happy-dom test that mounts an editor fetches the TextMate WebAssembly from port 3000.
          environmentOptions: {
            happyDOM: {
              settings: {
                fetch: { virtualServers: [{ url: "http://localhost:3000/@fs/", directory: "/" }] },
              },
            },
          },
          exclude: [
            ...configDefaults.exclude,
            "bench/**",
            ...FAKE_ELECTRON_TESTS,
            ...RENDERER_TESTS,
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "renderer",
          include: RENDERER_TESTS,
          setupFiles: ["test/renderer-setup.ts"],
          testTimeout: 60_000,
          hookTimeout: 240_000,
          // WARNING: a second worker, or isolation, starts an Electron per test file.
          isolate: false,
          maxWorkers: 1,
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        resolve: { alias: [{ find: /^electron$/u, replacement: FAKE_ELECTRON }] },
        test: { name: "main", include: FAKE_ELECTRON_TESTS },
      },
    ],
  },
});
