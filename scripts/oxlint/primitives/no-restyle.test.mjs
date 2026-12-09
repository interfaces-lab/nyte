import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

const run = promisify(execFile);

const here = import.meta.dirname;

const repoRoot = join(here, "../../..");

const fixture = join(here, "fixtures/restyle-fixture.tsx");

const configDirectory = mkdtempSync(join(tmpdir(), "nyte-no-restyle-"));

let violations = [];

const findLine = (needle) => {
  const index = readFileSync(fixture, "utf8")
    .split("\n")
    .findIndex((line) => line.includes(needle));

  if (index < 0) throw new Error(`fixture line not found: ${needle}`);

  return index + 1;
};

const message = (needle) =>
  violations.find((entry) => entry.line === findLine(needle))?.message ?? "";

before(async () => {
  const config = join(configDirectory, "oxlintrc.json");
  writeFileSync(
    config,
    JSON.stringify({
      categories: {},
      jsPlugins: [join(here, "index.js")],
      rules: { "nyte-primitives/no-restyle": "error" },
    }),
  );

  const result = await run("node", [
    join(repoRoot, "node_modules/oxlint/bin/oxlint"),
    "--config",
    config,
    "--format",
    "json",
    fixture,
  ]).catch((error) => ({
    stdout:
      typeof error === "object" &&
      error !== null &&
      "stdout" in error &&
      typeof error.stdout === "string"
        ? error.stdout
        : "",
  }));

  if (!result.stdout.startsWith("{")) throw new Error(`oxlint did not report: ${result.stdout}`);

  const report = JSON.parse(result.stdout);

  violations = (report.diagnostics ?? []).map((diagnostic) => ({
    message: diagnostic.message,
    line: diagnostic.labels?.[0]?.span.line ?? 0,
  }));
});

after(() => {
  rmSync(configDirectory, { recursive: true, force: true });
});

await test("reports only properties outside each component's contract", () => {
  assert.deepEqual(
    new Set(violations.map((entry) => entry.line)),
    new Set([
      findLine(">Padded<"),
      findLine(">Typed<"),
      findLine(">Paint<"),
      findLine(">Classed<"),
      findLine(">Inline<"),
    ]),
  );
});

for (const row of [
  { needle: ">Padded<", fix: "<Button> owns its spacing and colours" },
  { needle: ">Padded<", fix: "paddingInline and backgroundColor (from styles.padded)" },
  { needle: ">Padded<", fix: "Choose its look with variant, size, tone, iconOnly, and pill" },
  { needle: ">Padded<", fix: "packages/ui/src/button.tsx" },
  { needle: ">Typed<", fix: "fontSize, lineHeight, and letterSpacing (from text.sm)" },
  { needle: ">Classed<", fix: "<Button> takes no className" },
  { needle: ">Inline<", fix: "<Button> takes no style" },
  { needle: ">Inline<", fix: "Place it through xstyle, which takes" },
]) {
  await test(`${row.needle} names ${row.fix}`, () => {
    assert.ok(
      message(row.needle).includes(row.fix),
      `${JSON.stringify(message(row.needle))} lacks ${JSON.stringify(row.fix)}`,
    );
  });
}

for (const needle of [">Hooks<", `variant="bare"`, ">Host<", ">HostClassed<"]) {
  await test(`leaves ${needle} alone`, () => {
    assert.equal(message(needle), "");
  });
}
