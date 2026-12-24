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

// Elyx draws no <use>, so a file icon carries its own shapes instead of pointing at the sprite.
const ownShapes = {
  name: "own-shapes",
  enforce: "pre",
  transform: {
    filter: { id: /ui\/src\/file-type-icon\.tsx$/u },
    handler: (code) => ({
      code: `${code.replace("<use href={`#${icon.name}`} />", "{shapes(icon.name)}")}
function shapes(name) {
  const symbol = spriteMarkup.__html.split('id="' + name + '"')[1]?.split("</symbol>")[0] ?? "";
  return [...symbol.matchAll(/<path ([^>]*)>/gu)].map(([, tag], index) => {
    const read = (key) => new RegExp('(?:^| )' + key + '="([^"]*)"', "u").exec(tag)?.[1];
    return <path key={index} d={read("d")} fill={read("fill")} fillRule={read("fill-rule")} opacity={read("opacity")} />;
  });
}
`,
      map: null,
    }),
  },
};

// Elyx ignores `scale` on an SVG shape, so a closed pane is drawn at its closed size.
const closedPanes = {
  name: "closed-panes",
  enforce: "pre",
  transform: {
    filter: { id: /ui\/src\/icon\.tsx$/u },
    handler: (code) => ({
      code: `${code
        .replace("{...pane.rect}", "{...(visible ? pane.rect : closedRect(side, pane.rect))}")
        .replace("!visible && pane.hidden", "null")}
function closedRect(side, rect) {
  if (side === "bottom") return { ...rect, y: rect.y + (rect.height * 2) / 3, height: rect.height / 3 };
  const width = rect.width / 3;
  return { ...rect, width, x: side === "right" ? rect.x + rect.width - width : rect.x };
}
`,
      map: null,
    }),
  },
};

// See prose.tsx.
const plainProse = {
  name: "plain-prose",
  enforce: "pre",
  resolveId: {
    filter: { id: /shared\/prose\.tsx$/u },
    handler: () => resolve(here, "prose.tsx"),
  },
};

// Canvases run code in a frame, which Elyx can't, and bring a compiler with them.
const noCanvas = {
  name: "no-canvas",
  enforce: "pre",
  resolveId: { filter: { id: /reply-island\.tsx$/u }, handler: () => "\0no-canvas" },
  load: { filter: { id: /no-canvas$/u }, handler: () => "export const ReplyIsland = () => null;" },
};

// Elyx's parser reads a variable named "as" as the keyword.
const noAs = {
  name: "no-as",
  transform: {
    filter: { id: /@tiptap/u, code: /let as\b/u },
    handler: (code) => ({
      code: code
        .replaceAll(/(?<![.\w"'`])as(?=\s*[=,)])/gu, "asTag")
        .replaceAll(/let as\b/gu, "let asTag"),
      map: null,
    }),
  },
};

export default defineConfig({
  root: here,
  cacheDir: resolve(tmpdir(), "nyte-design-vite"),
  logLevel: "warn",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    ownShapes,
    closedPanes,
    plainProse,
    noCanvas,
    noAs,
    rawIcons,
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
      entry: resolve(here, "index.ts"),
      formats: ["es"],
      fileName: () => "kit.js",
      cssFileName: "kit",
    },
    rolldownOptions: {
      onwarn: () => undefined,
      output: { codeSplitting: false },
    },
  },
});
