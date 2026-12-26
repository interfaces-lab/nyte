import { stylex } from "@nyte-ai/ui/stylex";
import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [stylex.rollup({ devMode: "css-only" })],
  resolve: { conditions: ["nyte-source", ...defaultClientConditions] },
  ssr: { resolve: { conditions: ["nyte-source", ...defaultServerConditions] } },
  test: {
    globalSetup: ["../../scripts/test-deadline.mjs"],
    server: { deps: { inline: [/packages\/ui\//] } },
  },
});
