#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

let values;
try {
  ({ values } = parseArgs({
    options: {
      mac: { type: "boolean", short: "m" },
      linux: { type: "boolean", short: "l" },
      win: { type: "boolean", short: "w" },
      publish: { type: "string", short: "p" },
    },
  }));
} catch (error) {
  const flag = /'(-[^' ]*)/.exec(error.message)?.[1] ?? "";
  process.stderr.write(`Unknown argument: ${flag.replace(/^-+/, "")}\n`);
  process.exit(1);
}

const dist = join(process.cwd(), "dist");
mkdirSync(dist, { recursive: true });
writeFileSync(join(dist, "Nyte-arm64.dmg"), "dmg");
process.stdout.write(`packaged dist/Nyte-arm64.dmg publish=${values.publish ?? "onTag"}\n`);
