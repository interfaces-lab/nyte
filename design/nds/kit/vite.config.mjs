import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, resolve } from "node:path";
import { stylex } from "../../../packages/ui/stylex.mjs";
import { defaultClientConditions, defineConfig, esmExternalRequirePlugin } from "vite";

const here = import.meta.dirname;

// One small module per component: Elyx stops a module that takes long to load.
const entry = Object.fromEntries(
  readdirSync(resolve(here, "gen"))
    .filter((file) => file.endsWith(".ts"))
    .map((file) => [basename(file, ".ts"), resolve(here, "gen", file)]),
);

// Elyx draws no SVG masks. Central Icons can draw their shapes directly instead.
const rawIcons = {
  name: "raw-icons",
  transform: {
    filter: { id: /@central-icons-react\/.*\.mjs/u },
    handler: (code) => ({ code: code.replaceAll('="masked"', '="raw"'), map: null }),
  },
};

// It doesn't resolve <use> across documents either, so a file icon carries its own shapes.
const inlineFileIcons = {
  name: "inline-file-icons",
  enforce: "pre",
  transform: {
    filter: { id: /packages\/ui\/src\/file-type-icon\.tsx$/u },
    handler: (code) => {
      const use = "<use href={`#${icon.name}`} />";
      if (!code.includes(use)) throw new Error("file-type-icon.tsx no longer draws <use>; update inlineFileIcons.");
      return {
        code: `import { SymbolShapes } from ${JSON.stringify(resolve(here, "symbol-shapes.tsx"))};\n${code.replace(use, "<SymbolShapes sprite={spriteMarkup.__html} name={icon.name} />")}`,
        map: null,
      };
    },
  },
};

// Its parser takes `type` in an export list for TypeScript's modifier.
const noTypeExport = {
  name: "no-type-export",
  renderChunk: (code) =>
    /^export \{.*\btype\b/mu.test(code)
      ? {
          code: code.replace(
            /^export \{(.*)\};?$/mu,
            (_, names) =>
              `const typeTokens = type;\nexport {${names.replace(/\btype\b(?: as (\w+))?/u, (__, alias) => `typeTokens as ${alias ?? "type"}`)}};`,
          ),
          map: null,
        }
      : null,
};

// A responsive chart measures its box, and Elyx has no size to give it.
const sizedCharts = {
  name: "sized-charts",
  enforce: "pre",
  transform: {
    filter: { id: /packages\/ui\/src\/chart\.tsx$/u },
    handler: (code) => {
      if (!/^\s+responsive$/mu.test(code)) throw new Error("chart.tsx no longer sets responsive; update sizedCharts.");
      return { code: code.replace(/^\s+responsive$/mu, "width={480}\nheight={height + AXIS_HEIGHT}"), map: null };
    },
  },
};

// A toast stack waits to hear that it is the page's first, which takes an event Elyx never sends.
const eagerToasts = {
  name: "eager-toasts",
  enforce: "pre",
  transform: {
    filter: { id: /packages\/ui\/src\/toast\.tsx$/u },
    handler: (code) => {
      const wait = "if (owner !== id) return null;";
      if (!code.includes(wait)) throw new Error("toast.tsx no longer waits for its owner; update eagerToasts.");
      return { code: code.replace(wait, "void owner;"), map: null };
    },
  },
};

export default defineConfig({
  root: here,
  cacheDir: resolve(tmpdir(), "nyte-nds-design-vite"),
  logLevel: "warn",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    inlineFileIcons,
    sizedCharts,
    eagerToasts,
    rawIcons,
    noTypeExport,
    stylex.vite({ useCSSLayers: true, lightningcssOptions: { targets: { chrome: 123 << 16 } } }),
    esmExternalRequirePlugin({
      external: ["react", "react-dom", "react-dom/client", "react/jsx-runtime"],
    }),
  ],
  resolve: {
    conditions: ["nyte-source", ...defaultClientConditions],
    dedupe: ["react", "react-dom"],
  },
  build: {
    outDir: resolve(here, "out"),
    emptyOutDir: true,
    minify: false,
    cssMinify: false,
    cssTarget: "chrome123",
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    lib: {
      entry: { ...entry, primitives: resolve(here, "primitives.tsx"), "surface-theme": resolve(here, "surface-theme.ts") },
      formats: ["es"],
      fileName: (_, name) => `${name}.js`,
      cssFileName: "nds",
    },
    rolldownOptions: { onwarn: () => undefined, output: { chunkFileNames: "shared/[name].js" } },
  },
});
