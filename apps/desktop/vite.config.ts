import { resolve } from "node:path";
import { stylex } from "@nyte-ai/ui/stylex";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";

export default defineConfig({
  root: "src/renderer",
  base: "/",
  plugins: [
    stylex.vite({
      useCSSLayers: true,
      lightningcssOptions: { targets: { chrome: 123 << 16 } },
    }),
    react({ compiler: true }),
  ],
  server: {
    warmup: { clientFiles: ["./main.tsx", "./code/main.tsx"] },
  },
  optimizeDeps: {
    // WARNING: StyleX's unplugin loads each import of a StyleX file; holding deps until the crawl ends deadlocks a cold start.
    holdUntilCrawlEnd: false,
    exclude: ["@nyte-ai/ui"],
    include: ["react", "react-dom/client"],
  },
  resolve: {
    conditions: ["nyte-source", ...defaultClientConditions],
    dedupe: ["react", "react-dom"],
  },
  build: {
    outDir: "../../out/renderer",
    emptyOutDir: true,
    rolldownOptions: {
      input: [
        resolve(import.meta.dirname, "src/renderer/index.html"),
        resolve(import.meta.dirname, "src/renderer/code.html"),
      ],
    },
  },
});
