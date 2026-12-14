import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { test } from "node:test";

const run = promisify(execFile);

const here = import.meta.dirname;

const fixture = join(here, "fixtures/inset-holds-gap-fixture.ts");

await test("a painted container pads at least its gap on the same axis", async () => {
  const directory = mkdtempSync(join(tmpdir(), "nyte-inset-holds-gap-"));

  try {
    const config = join(directory, "oxlintrc.json");
    writeFileSync(
      config,
      JSON.stringify({
        categories: {},
        jsPlugins: [join(here, "index.js")],
        rules: { "nyte-design/inset-holds-gap": "error" },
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

    const styleAt = (line) =>
      lines
        .slice(0, line)
        .findLast((text) => /^ {2}\w+: \{$/.test(text))
        ?.trim()
        .split(":")[0];

    const found = (report.diagnostics ?? [])
      .map((entry) => `${styleAt(entry.labels?.[0]?.span.line ?? 0)} ${entry.code ?? ""}`)
      .sort();

    assert.deepEqual(found, [
      "conditionalGap nyte-design(inset-holds-gap)",
      "tightColumn nyte-design(inset-holds-gap)",
      "tightGrid nyte-design(inset-holds-gap)",
      "tightRow nyte-design(inset-holds-gap)",
    ]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
