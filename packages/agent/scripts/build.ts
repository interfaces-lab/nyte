import process from "node:process";
import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/nyte-agent.cjs",
  bundle: true,
  minify: true,
  treeShaking: true,
  platform: "node",
  format: "cjs",
  target: "node26",
  define: { NYTE_BUILT_VERSION: JSON.stringify(process.env["NYTE_RELEASE_VERSION"] ?? "dev") },
  logLevel: "warning",
});
