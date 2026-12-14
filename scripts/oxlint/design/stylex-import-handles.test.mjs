import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { test } from "node:test";

const run = promisify(execFile);

const here = import.meta.dirname;

const fixture = join(here, "fixtures/stylex-import-handles-fixture.ts");

await test("create() reads only handles from a .stylex module", async () => {
  const directory = mkdtempSync(join(tmpdir(), "nyte-stylex-import-handles-"));

  try {
    const config = join(directory, "oxlintrc.json");
    writeFileSync(
      config,
      JSON.stringify({
        categories: {},
        jsPlugins: [join(here, "index.js")],
        rules: { "nyte-design/stylex-import-handles": "error" },
      }),
    );

    const result = await run("node", [
      join(here, "../../../node_modules/oxlint/bin/oxlint"),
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

    const report = JSON.parse(result.stdout);

    const lines = readFileSync(fixture, "utf8").split("\n");

    const styleAt = (line) => /^ {2}(\w+):/.exec(lines[line - 1] ?? "")?.[1];

    const found = (report.diagnostics ?? [])
      .map((entry) => `${styleAt(entry.labels?.[0]?.span.line ?? 0)} ${entry.code ?? ""}`)
      .sort();

    assert.deepEqual(found, [
      "aliasedStyle nyte-design(stylex-import-handles)",
      "conditionalValue nyte-design(stylex-import-handles)",
      "dynamic nyte-design(stylex-import-handles)",
      "functionExport nyte-design(stylex-import-handles)",
      "namespaceValue nyte-design(stylex-import-handles)",
      "plainKey nyte-design(stylex-import-handles)",
      "plainObject nyte-design(stylex-import-handles)",
      "reexportedObject nyte-design(stylex-import-handles)",
      "templateValue nyte-design(stylex-import-handles)",
    ]);

    assert.match(
      report.diagnostics.find((entry) => styleAt(entry.labels[0].span.line) === "plainObject")
        .message,
      /^rhythm\.section reads `rhythm`, which comes from \.\/stylex-import-handles\.stylex\.ts but isn't/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
