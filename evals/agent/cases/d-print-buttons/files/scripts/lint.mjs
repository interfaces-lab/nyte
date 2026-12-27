import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const RULES = [
  {
    name: "no-arbitrary-values",
    pattern: /[a-z]+(?:-[a-z]+)*-\[[^\]]+\]/g,
    text: "hardcodes an off-token value",
  },
  {
    name: "no-raw-colors",
    pattern: /\b(?:bg|text|border)-(?:white|black|gray-\d+)(?:\/\d+)?/g,
    text: "is a raw color",
  },
];

function sources(folder) {
  return readdirSync(folder, { recursive: true })
    .filter((path) => path.endsWith(".tsx") && !path.includes("node_modules"))
    .map((path) => join(folder, path));
}

const files = process.argv.slice(2).filter((path) => !path.startsWith("-"));
let warnings = 0;

for (const file of files.length > 0 ? files : sources("apps")) {
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((line, index) => {
      for (const rule of RULES) {
        for (const [match] of line.matchAll(rule.pattern)) {
          warnings += 1;
          console.log(
            `  ! ${rule.name}: "${match}" ${rule.text}. Use a theme token.\n    ${file}:${index + 1}`,
          );
        }
      }
    });
}

console.log(`\nFound ${warnings} warnings and 0 errors.`);
