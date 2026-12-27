import { statSync } from "node:fs";
import { join } from "node:path";

const out = join(import.meta.dirname, "..", "out");

const BUDGETS_KIB = { "main/index.js": 480, "renderer/assets/main.js": 3490 };

let over = false;

for (const [name, budget] of Object.entries(BUDGETS_KIB)) {
  const size = statSync(join(out, name)).size / 1024;
  if (size <= budget) continue;
  over = true;
  process.stderr.write(`${name}: ${size.toFixed(1)} KiB exceeds the ${budget} KiB budget\n`);
}

if (over && !process.argv.includes("--warn-budgets")) {
  process.exit(1);
}
