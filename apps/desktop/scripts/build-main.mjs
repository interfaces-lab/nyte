import { resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "..");

// WARNING: the packaged app ships no node_modules; the CommonJS ws and electron-updater bundled into ESM main need this require.
const esmRequire = {
  js: 'import { createRequire as __nyteCreateRequire } from "node:module"; const require = __nyteCreateRequire(import.meta.url);',
};

export const mainBuilds = [
  {
    entryPoints: [resolve(root, "src/main/launch.ts")],
    outfile: resolve(root, "out/main/launch.js"),
    format: "esm",
    platform: "node",
    target: "node24",
  },
  {
    entryPoints: [resolve(root, "src/main/index.ts")],
    outfile: resolve(root, "out/main/index.js"),
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node24",
    sourcemap: true,
    banner: esmRequire,
    external: ["electron", "bufferutil", "utf-8-validate"],
  },
  {
    entryPoints: [resolve(root, "src/preload/index.ts")],
    outfile: resolve(root, "out/preload/index.cjs"),
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node24",
    sourcemap: true,
    external: ["electron"],
  },
  {
    entryPoints: [resolve(root, "src/preload/browser-page.ts")],
    outfile: resolve(root, "out/preload/browser-page.cjs"),
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node24",
    sourcemap: true,
    external: ["electron"],
  },
];

if (import.meta.main) await Promise.all(mainBuilds.map((options) => build(options)));
