import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stylex } from "@nyte-ai/ui/stylex";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";
import type { Plugin } from "vite";

const parityDir = fileURLToPath(new URL(".", import.meta.url));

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
  root: parityDir,
  base: "./",
  plugins: [
    shareCentralIconBase(),
    stylex.vite({
      useCSSLayers: true,
      lightningcssOptions: { targets: { chrome: 123 << 16 } },
    }),
    react({ compiler: true }),
  ],
  resolve: {
    conditions: ["nyte-source", ...defaultClientConditions],
    dedupe: ["react", "react-dom", "@stylexjs/stylex", "motion", "@nyte-ai/ui"],
  },
  build: {
    outDir: resolve(parityDir, "dist-ported"),
    emptyOutDir: true,
    rollupOptions: {
      input: resolve(parityDir, "ported.html"),
    },
  },
});
