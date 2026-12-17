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
import { role } from "@nyte-ai/ui/styles/vars.stylex";

export const styles = create({
  forced: { color: "inherit !important" },
  spaced: { display: { default: "flex", ":disabled": "none ! important" } },
  dynamic: (width: string) => ({ width: \`\${width} !important\` }),
  plain: { color: role.contentPrimary, display: "flex" },
});
`;

await test("no-important flags !important in StyleX values only", async () => {
  const directory = mkdtempSync(join(tmpdir(), "nyte-no-important-"));

  try {
    const fixture = join(directory, "fixture.ts");
    const config = join(directory, "oxlintrc.json");
    writeFileSync(fixture, source);
    writeFileSync(
      config,
      JSON.stringify({
        categories: {},
        jsPlugins: [join(here, "index.js")],
        rules: { "nyte-design/no-important": "error" },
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
    const found = JSON.parse(result.stdout)
      .diagnostics.map((entry) => /^ {2}(\w+):/.exec(lines[entry.labels[0].span.line - 1])?.[1])
      .sort();

    assert.deepEqual(found, ["dynamic", "forced", "spaced"]);
    assert.match(
      JSON.parse(result.stdout).diagnostics[0].message,
      /beats every cascade layer.*last in props\(\)/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
