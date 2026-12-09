import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { test } from "node:test";

const execute = promisify(execFile);

const rules = [
  "nyte-primitives/no-clickable-non-control",
  "nyte-primitives/drag-only-touch-action",
  "nyte-primitives/restore-popup-focus",
  "nyte-primitives/accessible-pressable",
  "nyte-copy/specific-confirm-label",
  "nyte-copy/no-disabled-caption",
  "nyte-copy/title-case-control-label",
];

const plugins = [
  "./design/index.js",
  "./primitives/index.js",
  "./copy/index.js",
];

const code = (rule) => rule.replace(/^([\w-]+)\/(.+)$/, "$1($2)");

const ruleCode = (name) => code(rules.find((rule) => rule.endsWith(`/${name}`)));

await test("interaction guards reject regressions and accept semantic controls", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nyte-interaction-lint-"));

  try {
    const config = join(directory, "oxlintrc.json");
    await writeFile(
      config,
      JSON.stringify({
        categories: { correctness: "off" },
        jsPlugins: plugins.map((plugin) => fileURLToPath(new URL(plugin, import.meta.url))),
        rules: Object.fromEntries(rules.map((rule) => [rule, "error"])),
      }),
    );
    const rejected = join(directory, "rejected.tsx");
    const accepted = join(directory, "accepted.tsx");
    await writeFile(
      rejected,
      `const layout = { touchAction: "none" };
const controls = <><div onClick={() => {}} /><Dialog.Popup finalFocus={false} /><Pressable onPress={() => {}} /><Button>Confirm</Button><Button>save file</Button><MenuItem meta={disabled ? "No file open" : "⌘S"}>Save</MenuItem></>;`,
    );
    await writeFile(
      accepted,
      `const layout = { touchAction: "manipulation" };
const controls = <><button onClick={() => {}} /><div role="option" onClick={() => {}} /><Dialog /><Pressable accessibilityRole="link" /><Button>Delete File</Button><p>No {count} matches</p><MenuItem disabled={disabled} meta="⌘S">Save</MenuItem><p>OK</p><Button>Use iCloud</Button><div onClick={(event) => event.stopPropagation()} /><Pressable role="button" aria-label="Close" onPress={() => {}} /><p>{telemetryDisabled && <span>Telemetry is off</span>}</p></>;`,
    );

    const output = await execute("node", [
      fileURLToPath(new URL("../../node_modules/oxlint/bin/oxlint", import.meta.url)),
      "--config",
      config,
      "--format",
      "json",
      rejected,
      accepted,
    ]).catch((error) => {
      if (typeof error === "object" && error !== null && typeof error.stdout === "string") {
        return { stdout: error.stdout };
      }
      throw error;
    });

    const report = JSON.parse(output.stdout);
    assert.ok(
      Array.isArray(report.diagnostics) &&
        report.diagnostics.every(
          (diagnostic) =>
            typeof diagnostic.code === "string" && typeof diagnostic.message === "string",
        ),
      "oxlint reports diagnostics with a code and a message",
    );
    assert.deepEqual(
      report.diagnostics
        .map((diagnostic) => diagnostic.code)
        .sort((first, second) => first.localeCompare(second)),
      rules.map(code).sort((first, second) => first.localeCompare(second)),
    );

    const message = (name) =>
      report.diagnostics.find((diagnostic) => diagnostic.code === ruleCode(name))?.message ?? "";

    assert.ok(message("no-clickable-non-control").includes("<div onClick> is not a control"));
    assert.ok(message("restore-popup-focus").includes("finalFocus={false} on <Dialog.Popup>"));
    assert.ok(message("specific-confirm-label").includes('"Confirm" does not say what happens'));
    assert.ok(message("title-case-control-label").includes('Write "Save File"'));
    assert.ok(message("no-disabled-caption").includes('only while "disabled" holds'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
