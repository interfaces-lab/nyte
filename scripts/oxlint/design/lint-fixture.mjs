import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const here = import.meta.dirname;

export const lintFixture = async (name, rules) => {
  const fixture = join(here, `fixtures/${name}-fixture.ts`);
  const directory = mkdtempSync(join(tmpdir(), `nyte-${name}-`));

  try {
    const config = join(directory, "oxlintrc.json");
    writeFileSync(
      config,
      JSON.stringify({ categories: {}, jsPlugins: [join(here, "index.js")], rules }),
    );
    const { stdout } = await run("node", [
      join(here, "../../../node_modules/oxlint/bin/oxlint"),
      "--config",
      config,
      "--format",
      "json",
      fixture,
    ]).catch((error) => error);
    const lines = readFileSync(fixture, "utf8").split("\n");

    return (JSON.parse(stdout).diagnostics ?? []).map((entry) => ({
      style: styleAt(lines, entry.labels?.[0]?.span.line ?? 0),
      code: entry.code,
      message: entry.message,
    }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

const STYLE_LINE = /^ {2}\w+:/;

const styleAt = (lines, line) =>
  lines
    .slice(0, line)
    .findLast((text) => STYLE_LINE.test(text))
    ?.trim()
    .split(":")[0];
