import { copyFile, cp, rm } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const codemodeWorker = fileURLToPath(import.meta.resolve("@earendil-works/pi-codemode/worker"));

await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/nyte-agent.cjs",
  bundle: true,
  minify: true,
  treeShaking: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  // WARNING: The Claude Agent SDK reads import.meta.url, which a CommonJS bundle has none of. Without this the built worker can't load it and Claude Code is never listed.
  banner: { js: 'const __nyteImportMetaUrl = require("node:url").pathToFileURL(__filename).href;' },
  define: {
    NYTE_BUILT_VERSION: JSON.stringify(process.env["NYTE_RELEASE_VERSION"] ?? "dev"),
    NYTE_CODEMODE_BESIDE: "true",
    NYTE_EXTENSIONS_BESIDE: "true",
    "import.meta.url": "__nyteImportMetaUrl",
  },
  logOverride: { "empty-import-meta": "silent" },
  logLevel: "warning",
});

await build({
  entryPoints: [codemodeWorker],
  outfile: "dist/codemode-worker.cjs",
  bundle: true,
  minify: true,
  treeShaking: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  logLevel: "warning",
});

await copyFile(
  fileURLToPath(import.meta.resolve("quickjs-wasi/quickjs.wasm")),
  "dist/quickjs.wasm",
);

await rm("dist/extensions", { recursive: true, force: true });
await cp("extensions", "dist/extensions", { recursive: true });
