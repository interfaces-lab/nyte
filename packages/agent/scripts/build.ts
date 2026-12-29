import { copyFile, cp, rm } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const common = {
  bundle: true,
  minify: true,
  treeShaking: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  logLevel: "warning",
} as const;

await build({
  ...common,
  entryPoints: ["src/main.ts"],
  outfile: "dist/nyte-agent.cjs",
  // WARNING: The Claude Agent SDK reads import.meta.url, which a CommonJS bundle has none of. Without this the built worker can't load it and Claude Code is never listed.
  banner: { js: 'const __nyteImportMetaUrl = require("node:url").pathToFileURL(__filename).href;' },
  define: {
    NYTE_BUILT_VERSION: JSON.stringify(process.env["NYTE_RELEASE_VERSION"] ?? "dev"),
    NYTE_CODEMODE_BESIDE: "true",
    NYTE_EXTENSIONS_BESIDE: "true",
    NYTE_GROK_BUILD_WORKER_BESIDE: "true",
    "import.meta.url": "__nyteImportMetaUrl",
  },
  logOverride: { "empty-import-meta": "silent" },
});

await build({
  ...common,
  entryPoints: {
    "codemode-worker": fileURLToPath(import.meta.resolve("@earendil-works/pi-codemode/worker")),
    "grok-build-worker": "src/harness/grok-build-worker.ts",
  },
  outdir: "dist",
  outExtension: { ".js": ".cjs" },
});

await copyFile(
  fileURLToPath(import.meta.resolve("quickjs-wasi/quickjs.wasm")),
  "dist/quickjs.wasm",
);

await rm("dist/extensions", { recursive: true, force: true });
await cp("extensions", "dist/extensions", { recursive: true });
