import { globSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

let errors = 0;

const files = globSync("{apps,packages}/**/*.ts", {
  exclude: ["**/node_modules/**", "**/*.test.ts"],
});

for (const file of files.sort()) {
  try {
    await import(pathToFileURL(resolve(file)).href);
  } catch (error) {
    errors += 1;
    process.stdout.write(`${file}: ${error.message}\n`);
  }
}

process.stdout.write(`Checked ${files.length} files, ${errors} errors.\n`);
process.exit(errors === 0 ? 0 : 1);
