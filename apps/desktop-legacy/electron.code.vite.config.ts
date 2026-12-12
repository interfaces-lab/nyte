import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import { resolve } from "node:path";
import { defaultClientConditions } from "vite";
import type { Plugin } from "vite";
import { shareCentralIconBase, stylex } from "@nyte-ai/app/vite";

export default defineConfig({
  main: {
    build: {
      outDir: "out-code/main",
      target: "node24",
      rolldownOptions: {
        input: { code: resolve("src/code/main.ts") },
        output: { entryFileNames: "[name].js" },
      },
    },
  },
  preload: {
    build: {
      outDir: "out-code/preload",
      externalizeDeps: false,
      target: "node24",
      rolldownOptions: {
        input: { code: resolve("src/code/preload.ts") },
        output: { format: "cjs", entryFileNames: "[name].js" },
      },
    },
  },
  renderer: {
    root: resolve("src/code"),
    plugins: [
      shareCentralIconBase(),
      stylex.vite({
        useCSSLayers: true,
        lightningcssOptions: { targets: { chrome: 152 << 16 } },
      }),
      react({ compiler: true }),
      {
        name: "nyte:serve-devtools",
        apply: "serve",
        transformIndexHtml: () => [
          { tag: "script", attrs: { type: "module", src: "/devtools.ts" }, injectTo: "body" },
        ],
      } satisfies Plugin,
    ],
    optimizeDeps: {
      exclude: ["@nyte-ai/ui", "@nyte-ai/app"],
      include: ["react", "react-dom/client"],
    },
    resolve: {
      conditions: ["nyte-source", ...defaultClientConditions],
      dedupe: ["react", "react-dom"],
    },
    build: {
      outDir: resolve("out-code/renderer"),
      target: "chrome152",
      rolldownOptions: { input: { code: resolve("src/code/code.html") } },
    },
  },
});
