import { stylex } from "@nyte-ai/ui/stylex";
import react from "@vitejs/plugin-react";
import { defaultClientConditions } from "vite";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [stylex.rollup({ devMode: "css-only" }), react({ compiler: true })],
  resolve: {
    conditions: ["nyte-source", ...defaultClientConditions],
  },
  test: {
    exclude: [...configDefaults.exclude, "bench/**"],
  },
});
