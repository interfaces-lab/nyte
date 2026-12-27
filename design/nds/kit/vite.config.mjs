import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { stylex } from "../../../packages/ui/stylex.mjs";
import { defaultClientConditions, defineConfig, esmExternalRequirePlugin } from "vite";

const here = import.meta.dirname;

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

export default defineConfig({
  root: here,
  cacheDir: resolve(tmpdir(), "nyte-nds-design-vite"),
  logLevel: "warn",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    inlineFileIcons,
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
      entry: { primitives: resolve(here, "primitives.tsx"), "surface-theme": resolve(here, "surface-theme.ts") },
      formats: ["es"],
      fileName: (_, name) => `${name}.js`,
      cssFileName: "nds",
    },
    rolldownOptions: { onwarn: () => undefined, output: { chunkFileNames: "shared/[name].js" } },
  },
});
