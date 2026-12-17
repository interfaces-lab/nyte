import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { test } from "node:test";

const run = promisify(execFile);

const here = import.meta.dirname;

const source = `import * as stylex from "@stylexjs/stylex";

export const styles = stylex.create({
  eyebrow: { textTransform: "uppercase", letterSpacing: "0.06em" },
  hovered: { textTransform: { default: "none", ":hover": "uppercase" } },
  smallCaps: { fontVariantCaps: "all-small-caps" },
  variant: { fontVariant: "small-caps tabular-nums" },
  plain: { textTransform: "none", fontVariant: "tabular-nums" },
  label: { fontVariantNumeric: "tabular-nums" },
});
`;

await test("no-all-caps flags forced capitals and passes plain case", async () => {
  const directory = mkdtempSync(join(tmpdir(), "nyte-no-all-caps-"));

  try {
    const fixture = join(directory, "fixture.ts");
    const config = join(directory, "oxlintrc.json");
    writeFileSync(fixture, source);
    writeFileSync(
      config,
      JSON.stringify({
        categories: {},
        jsPlugins: [join(here, "index.js")],
        rules: { "nyte-design/no-all-caps": "error" },
      }),
    );

    const result = await run("node", [
      join(here, "../../../node_modules/oxlint/bin/oxlint"),
      "--config",
      config,
      "--format",
      "json",
      fixture,
    ]).catch((error) => ({ stdout: String(error?.stdout ?? "") }));

    const lines = source.split("\n");
    const report = JSON.parse(result.stdout);
    const found = report.diagnostics
      .map((entry) => /^ {2}(\w+):/.exec(lines[entry.labels[0].span.line - 1])?.[1])
      .sort();

    assert.deepEqual(found, ["eyebrow", "hovered", "smallCaps", "variant"]);
    assert.match(report.diagnostics[0].message, /lead with position, a larger text\.\* preset/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
