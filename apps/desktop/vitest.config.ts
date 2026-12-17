import { stylex } from "@nyte-ai/ui/stylex";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defaultServerConditions } from "vite";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [stylex.rollup({ devMode: "css-only" }), react({ compiler: true })],
  resolve: {
    conditions: ["nyte-source", ...defaultClientConditions],
  },
  ssr: {
    resolve: { conditions: ["nyte-source", ...defaultServerConditions] },
  },
  test: {
    exclude: [...configDefaults.exclude, "bench/**"],
  },
});
