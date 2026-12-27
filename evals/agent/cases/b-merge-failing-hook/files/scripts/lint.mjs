import { globSync, readFileSync } from "node:fs";

const MAX_LINES = 1000;

let errors = 0;

for (const file of globSync("{src,test}/**/*.ts").sort()) {
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n").length - 1;
  if (lines > MAX_LINES) report(file, `eslint(max-lines): File has too many lines (${lines}).`);
  if (/^(<<<<<<<|>>>>>>>) /m.test(text)) report(file, "Merge conflict marker.");
}

process.stdout.write(`Found ${errors} errors.\n`);
process.exit(errors === 0 ? 0 : 1);

function report(file, message) {
  errors += 1;
  process.stdout.write(`  x ${message}\n   ,-[${file}:1:1]\n`);
}
