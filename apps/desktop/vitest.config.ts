import { resolve } from "node:path";
import { stylex } from "@nyte-ai/ui/stylex";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defaultServerConditions } from "vite";
import { configDefaults, defineConfig } from "vitest/config";

// WARNING: only these tests get the fake Electron; a main test elsewhere still imports the real package.
const FAKE_ELECTRON_TESTS = ["src/main/**/*.leaks.test.ts", "src/main/**/*.electron.test.ts"];

const FAKE_ELECTRON = resolve(import.meta.dirname, "test/fake-electron.ts");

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
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          exclude: [...configDefaults.exclude, "bench/**", ...FAKE_ELECTRON_TESTS],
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
