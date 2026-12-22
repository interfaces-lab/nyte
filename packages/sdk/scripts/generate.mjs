import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { advance } from "./revision.mjs";

const root = resolve(import.meta.dirname, "../../..");
const SCHEMA = "server/schema.json";
const LEDGER = "server/api/revision.json";
const TYPES = "packages/sdk/src/server/api.gen.ts";

const run = (command, args, cwd = root) =>
  execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  });
const read = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));

const before = { ledger: read(LEDGER), schema: read(SCHEMA) };
const printed = run(
  "sh",
  ["scripts/vt.sh", "go", "run", "./cmd/nyte", "server", "schema"],
  join(root, "server"),
);
const { ledger, changes } = advance(before.ledger, before.schema, JSON.parse(printed));

writeFileSync(join(root, SCHEMA), printed);
writeFileSync(join(root, LEDGER), `${JSON.stringify(ledger, null, 2)}\n`);
run("pnpm", ["exec", "oxfmt", SCHEMA, LEDGER]);
writeFileSync(join(root, TYPES), run("node", ["packages/sdk/scripts/gen-types.mjs"]));

if (ledger !== before.ledger) {
  const line = (label, names) => (names.length === 0 ? [] : [`  ${label}: ${names.join(", ")}`]);

  process.stderr.write(
    `${[
      `The API is at revision ${ledger.revision}.`,
      ...line("New methods", changes.added),
      ...line("New fields", changes.fields),
      ...line("Removed methods", changes.removed),
      ...line("Changed so older clients or servers refuse them", changes.changed),
      ...line("Older clients would misread, so they are told to update", changes.misread),
    ].join("\n")}\n`,
  );
}
