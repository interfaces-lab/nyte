import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

const run = promisify(execFile);

const here = import.meta.dirname;

const repoRoot = join(here, "../../..");

const directory = mkdtempSync(join(tmpdir(), "nyte-no-inline-style-"));

const fixture = join(directory, "fixture.tsx");

const source = [
  'import { motion } from "motion/react";',
  "export function Fixture({ width, open, x, rest }: Record<string, never>) {",
  "  return (",
  "    <>",
  "      <div style={{ gap: 8, padding: 12 }} />",
  '      <span style={{ whiteSpace: "normal" }} />',
  '      <i style={{ marginTop: "6px" }} />',
  "      <b style={{ marginInline: -4 }} />",
  "      <s style={{ paddingInline: 7 }} />",
  "      <s style={{ marginTop: -7 }} />",
  "      <u style={{ height: 24 }} />",
  "      <em style={{ color: `#fff` }} />",
  "      <p style={{ width }} />",
  '      <p style={{ left: `${String(x)}%`, "--offset": "4px" }} />',
  '      <p style={{ colorScheme: open ? "dark" : "light" }} />',
  "      <p style={{ ...rest }} />",
  "      <p style={rest} />",
  "      <p style={{ [width]: 4 }} />",
  "      <motion.div style={{ x: 0 }} />",
  "      <p data-style={{ gap: 8 }} />",
  "    </>",
  "  );",
  "}",
  "",
].join("\n");

const findLine = (needle) => {
  const index = source.split("\n").findIndex((line) => line.includes(needle));

  if (index < 0) throw new Error(`fixture line not found: ${needle}`);

  return index + 1;
};

let violations = [];

const messages = (needle) =>
  violations.filter((entry) => entry.line === findLine(needle)).map((entry) => entry.message);

before(async () => {
  writeFileSync(fixture, source);
  const config = join(directory, "oxlintrc.json");
  writeFileSync(
    config,
    JSON.stringify({
      categories: {},
      jsPlugins: [join(here, "index.js")],
      rules: { "nyte-design/no-inline-style": "error" },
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

  violations = (JSON.parse(result.stdout).diagnostics ?? []).map((diagnostic) => ({
    message: diagnostic.message,
    line: diagnostic.labels?.[0]?.span.line ?? 0,
  }));
});

after(() => {
  rmSync(directory, { recursive: true, force: true });
});

await test("reports each fixed value and nothing computed", () => {
  assert.deepEqual(
    violations.map((entry) => entry.line).sort((a, b) => a - b),
    [
      findLine("gap: 8, padding: 12"),
      findLine("gap: 8, padding: 12"),
      findLine("whiteSpace"),
      findLine('marginTop: "6px"'),
      findLine("marginInline: -4"),
      findLine("paddingInline: 7"),
      findLine("marginTop: -7"),
      findLine("height: 24"),
      findLine("color: `#fff`"),
    ],
  );
});

for (const row of [
  { needle: "gap: 8, padding: 12", fix: "style sets gap to the fixed value 8" },
  { needle: "gap: 8, padding: 12", fix: "space.s2 from @nyte-ai/ui/styles/schema.stylex" },
  { needle: "gap: 8, padding: 12", fix: "space.s3 from" },
  { needle: "whiteSpace", fix: 'whiteSpace to the fixed value "normal"' },
  { needle: "whiteSpace", fix: "Move it into a StyleX create() style applied with props()." },
  { needle: 'marginTop: "6px"', fix: "space.s1_5" },
  { needle: "marginInline: -4", fix: "calc(${space.s1} * -1)" },
  { needle: "paddingInline: 7", fix: "space.s1_5 (6) or space.s2 (8)" },
  { needle: "marginTop: -7", fix: "calc(${space.s1_5} * -1) (-6) or calc(${space.s2} * -1) (-8)" },
  { needle: "height: 24", fix: "avatar.sm, control.heightSm, or target.min" },
  { needle: "color: `#fff`", fix: "role.contentPrimary" },
]) {
  await test(`${row.needle} names ${row.fix}`, () => {
    assert.ok(
      messages(row.needle).some((text) => text.includes(row.fix)),
      `${JSON.stringify(messages(row.needle))} lacks ${JSON.stringify(row.fix)}`,
    );
  });
}
