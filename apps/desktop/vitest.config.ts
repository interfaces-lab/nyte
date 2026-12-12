import { stylex } from "@nyte-ai/ui/stylex";
import { defaultClientConditions } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [stylex.rollup({ devMode: "css-only" })],
  resolve: {
    conditions: ["nyte-source", ...defaultClientConditions],
  },
});
