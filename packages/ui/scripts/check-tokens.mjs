import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readGroups } from "./tokens.mjs";

const root = join(import.meta.dirname, "../../..");

const packages = join(root, "packages");

const resolveTokenFile = (file) =>
  file.startsWith("desktop/") ? join(root, "apps", file) : join(packages, file);

const lockPath = join(packages, "ui/test/token-lock.json");

const tokenFiles = [
  "ui/src/styles/theme.stylex.ts",
  "ui/src/styles/roles.stylex.ts",
  "ui/src/styles/tokens.stylex.ts",
  "desktop/src/renderer/theme/tokens.stylex.ts",
];

const handleFiles = [
  "ui/src/styles/vars.stylex.ts",
  "ui/src/styles/schema.stylex.ts",
  "desktop/src/renderer/theme/schema.stylex.ts",
];

const declared = new Set();

const groups = {};

for (const file of tokenFiles) {
  for (const [name, { values }] of await readGroups(resolveTokenFile(file))) {
    for (const property of Object.keys(values)) declared.add(property);
    groups[`${file} ${name}`] = Object.keys(values).sort();
  }
}

const problems = [];

const handles = {};

for (const file of handleFiles) {
  for (const [name, { values }] of await readGroups(resolveTokenFile(file))) {
    handles[`${file} ${name}`] = Object.keys(values).sort();

    for (const [key, value] of Object.entries(values)) {
      for (const [, property] of String(value).matchAll(/var\((--nyte-[\w-]+)/g)) {
        if (!declared.has(property)) {
          problems.push(`${file} ${name}.${key} reads undeclared ${property}`);
        }
      }
    }
  }
}

const lock = JSON.stringify({ groups, handles });

if (process.argv.includes("--update")) {
  writeFileSync(lockPath, `${JSON.stringify(JSON.parse(lock), null, 2)}\n`);
} else if (JSON.stringify(JSON.parse(readFileSync(lockPath, "utf8"))) !== lock) {
  problems.push(
    "The token surface changed. Review it, then run `pnpm --dir packages/ui lock:tokens`.",
  );
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}

console.log(`tokens: ${declared.size} properties, ${Object.values(handles).flat().length} handles`);
