import { resolve } from "node:path";
import { stylex } from "@nyte-ai/ui/stylex";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";
import type { Plugin } from "vite";

function shareCentralIconBase(): Plugin {
  const inlinedBase =
    /^(import \w+ from"react";)import \w+ from"react";.*?;(\w+)\.displayName="CentralIconBase";.*?;(var \w+=\w+\.memo\()/su;

  return {
    name: "nyte:share-central-icon-base",
    transform: {
      filter: { id: /\/@central-icons-react\/[^/]+\/Icon[^/]+\/index\.mjs(?:\?|$)/u },
      handler(code, id) {
        const match = inlinedBase.exec(code);

        if (match === null) this.error(`${id} no longer inlines CentralIconBase as expected`);

        const [inlined, reactImport, base, glyph] = match;

        return {
          code: `${reactImport}import{CentralIconBase as ${base}}from"../CentralIconBase/index.mjs";${glyph}${code.slice(inlined.length)}`,
          map: null,
        };
      },
    },
  };
}

export default defineConfig({
  root: "src/renderer",
  base: "/",
  plugins: [
    shareCentralIconBase(),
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
