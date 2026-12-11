import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stylex } from "@nyte-ai/ui/stylex";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";
import type { Plugin } from "vite";

const parityDir = fileURLToPath(new URL(".", import.meta.url));
const shimsDir = resolve(parityDir, "shims");
const appDir = resolve(parityDir, "../../app");
const appNodeModules = resolve(appDir, "node_modules");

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

function parityAppShims(): Plugin {
  const canvasPluginsTarget = resolve(appDir, "src/canvas/client-plugins.tsx");
  const deferredUrlsTarget = resolve(appDir, "src/lib/deferred-urls.ts");
  const canvasPluginsShim = resolve(shimsDir, "canvas-plugins.tsx");
  const deferredUrlsShim = resolve(shimsDir, "deferred-urls.ts");

  return {
    name: "nyte:parity-app-shims",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (importer === undefined || !source.startsWith(".")) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });

      if (resolved?.id === canvasPluginsTarget) return canvasPluginsShim;
      if (resolved?.id === deferredUrlsTarget) return deferredUrlsShim;

      return null;
    },
  };
}

export default defineConfig({
  root: parityDir,
  base: "./",
  plugins: [
    parityAppShims(),
    shareCentralIconBase(),
    stylex.vite({
      useCSSLayers: true,
      lightningcssOptions: { targets: { chrome: 123 << 16 } },
    }),
    react(),
  ],
  resolve: {
    conditions: ["nyte-source", ...defaultClientConditions],
    dedupe: ["react", "react-dom", "@stylexjs/stylex", "motion", "@nyte-ai/ui"],
    alias: [
      { find: /^@nyte-ai\/schema(?:\/.*)?$/u, replacement: resolve(shimsDir, "schema.ts") },
      {
        find: /^@nyte-ai\/plugin\/client(?:\/.*)?$/u,
        replacement: resolve(shimsDir, "plugin-client.ts"),
      },
      {
        find: /^@nyte-ai\/plugin\/(?:approvals|browser|canvas|codemode|design|desktop-settings|question|secret|web)\/.*$/u,
        replacement: resolve(shimsDir, "plugin-schemas.ts"),
      },
      { find: /^@nyte-ai\/sdk(?:\/client)?$/u, replacement: resolve(shimsDir, "sdk.ts") },
      {
        find: "@tanstack/react-query",
        replacement: resolve(appNodeModules, "@tanstack/react-query"),
      },
      {
        find: "@tanstack/react-router",
        replacement: resolve(appNodeModules, "@tanstack/react-router"),
      },
    ],
  },
  build: {
    outDir: resolve(parityDir, "dist-reference"),
    emptyOutDir: true,
    rollupOptions: {
      input: resolve(parityDir, "reference.html"),
    },
  },
});
