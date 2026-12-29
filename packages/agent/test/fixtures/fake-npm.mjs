import { appendFileSync, copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const versions = (process.env.FAKE_NPM_VERSIONS ?? "1.6.0,1.7.0").split(",");

if (process.env.FAKE_NPM_LOG !== undefined) {
  appendFileSync(process.env.FAKE_NPM_LOG, `${JSON.stringify({ args })}\n`);
}

if (args[0] === "view") {
  process.stdout.write(`${JSON.stringify(versions)}\n`);
  process.exit(0);
}

if (process.env.FAKE_NPM_FAIL === "1") {
  process.stderr.write("npm ERR! network request failed\n");
  process.exit(1);
}

const prefix = args[args.indexOf("--prefix") + 1];
const sdk = path.join(prefix, "node_modules", "@cursor", "sdk");

mkdirSync(sdk, { recursive: true });
copyFileSync(
  fileURLToPath(new URL("fake-cursor-sdk.cjs", import.meta.url)),
  path.join(sdk, "index.cjs"),
);
writeFileSync(
  path.join(sdk, "package.json"),
  JSON.stringify({
    name: "@cursor/sdk",
    version: versions.at(-1),
    exports: { ".": "./index.cjs", "./sqlite": "./index.cjs" },
  }),
);
