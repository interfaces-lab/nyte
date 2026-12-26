import { resolve } from "node:path";
import { stylex } from "@nyte-ai/ui/stylex";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";
import type { Plugin } from "vite";
import { SPLASH_ATTRIBUTE, SPLASH_HEAD, SPLASH_MARKUP } from "./src/shared/splash.ts";

const splash: Plugin = {
  name: "nyte-splash",
  transformIndexHtml: (html) =>
    html.includes(SPLASH_ATTRIBUTE)
      ? html.replace("</head>", `${SPLASH_HEAD}</head>`).replace("<body>", `<body>${SPLASH_MARKUP}`)
      : html,
};

export default defineConfig({
  root: "src/renderer",
  base: "/",
  plugins: [
    stylex.vite({
      useCSSLayers: true,
      lightningcssOptions: { targets: { chrome: 123 << 16 } },
      cssInjectionTarget: (file) => /(?:^|\/)global-[^/]+\.css$/u.test(file),
    }),
    react({ compiler: true }),
    splash,
  ],
  server: {
    warmup: { clientFiles: ["./main.tsx", "./code/main.tsx", "./settings/main.tsx"] },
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
      // WARNING: V8 holds a script with one character past Latin-1 at two bytes a character, so an ellipsis doubles a chunk.
      output: {
        charset: "ascii",
        // WARNING: StyleX puts every page's rules in one CSS file; it must be global.css, the one every page imports, or a page loads unstyled.
        codeSplitting: { groups: [{ name: "global", test: /[\\/]theme[\\/]global\.css$/u }] },
      },
      input: [
        resolve(import.meta.dirname, "src/renderer/index.html"),
        resolve(import.meta.dirname, "src/renderer/code.html"),
        resolve(import.meta.dirname, "src/renderer/settings.html"),
      ],
    },
  },
});
