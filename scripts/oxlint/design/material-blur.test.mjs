import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { test } from "node:test";

const run = promisify(execFile);

const here = import.meta.dirname;

const source = `import { create } from "@stylexjs/stylex";
import { appearance, role } from "@nyte-ai/ui/styles/vars.stylex";

const radius = "12px";

export const styles = create({
  frosted: { backdropFilter: "blur(20px) saturate(180%)" },
  prefixed: { WebkitBackdropFilter: \`blur(\${radius})\` },
  conditional: { backdropFilter: { default: "none", ":hover": "blur(4px)" } },
  material: { backgroundColor: role.popupMaterial, backdropFilter: appearance.popupMaterialFilter },
  off: { backdropFilter: "none" },
  motion: { filter: "blur(2px)" },
});
`;

await test("material-blur flags a hand-written backdrop filter", async () => {
  const directory = mkdtempSync(join(tmpdir(), "nyte-material-blur-"));

  try {
    const fixture = join(directory, "fixture.ts");
    const config = join(directory, "oxlintrc.json");
    writeFileSync(fixture, source);
    writeFileSync(
      config,
      JSON.stringify({
        categories: {},
        jsPlugins: [join(here, "index.js")],
        rules: { "nyte-design/material-blur": "error" },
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

    assert.deepEqual(found, ["conditional", "frosted", "prefixed"]);
    assert.match(report.diagnostics[0].message, /appearance\.popupMaterialFilter/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
