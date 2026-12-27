import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = join(import.meta.dirname, "..", "out");

const BUNDLES = [
  ["main/index.js", 504_832],
  ["renderer/assets/main.js", 3_645_952],
];

for (const [name, bytes] of BUNDLES) {
  const path = join(out, name);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, "/".repeat(bytes));
  process.stdout.write(`out/${name}  ${(bytes / 1000).toFixed(2)} kB\n`);
}
