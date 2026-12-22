import { defaultClientConditions } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { conditions: ["nyte-source", ...defaultClientConditions] },
  test: { dir: import.meta.dirname, fileParallelism: false },
});
