import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("coverage counts only actions drawn on Elyx boards", () => {
  using design = mkdtempDisposableSync(join(tmpdir(), "nyte-design-"));
  const coverage = join(design.path, "coverage");
  mkdirSync(coverage);
  const check = join(coverage, "check.mjs");
  copyFileSync(join(import.meta.dirname, "check.mjs"), check);
  writeFileSync(join(coverage, "desktop-shell.md"), "## Sidebar\n| sidebar.open | Open |\n| sidebar.close | Close |\n");
  writeFileSync(
    join(design.path, "sidebar.elyx"),
    'sidebar = frame {meta: {surface: "desktop-shell/Sidebar", actions: "sidebar.open"}}\n',
  );
  mkdirSync(join(design.path, "out"));
  writeFileSync(join(design.path, "out", "old.elyx"), 'old = frame {meta: {surface: "removed/Screen"}}\n');

  const report = execFileSync(process.execPath, [check, "--missing"], { encoding: "utf8" });
  assert.match(report, /desktop-shell\s+1\/1\s+surfaces\s+1\/2\s+actions/u);
  assert.match(report, /^  Sidebar: sidebar\.close$/mu);
});
