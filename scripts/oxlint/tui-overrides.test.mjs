import { deepEqual, equal } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, matchesGlob } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import repositoryConfig from "../../oxlint.config.ts";

const oxlintBin = fileURLToPath(new URL("../../node_modules/oxlint/bin/oxlint", import.meta.url));
const codePlugin = fileURLToPath(new URL("./code/index.ts", import.meta.url));

const checked = [
  "eslint/no-restricted-imports",
  "eslint/no-restricted-globals",
  "eslint/no-restricted-properties",
  "nyte-code/no-snake-case-fields",
];

const matches = (path, globs) => (globs ?? []).some((glob) => matchesGlob(path, glob));

function rulesFor(path) {
  const rules = { ...repositoryConfig.rules };

  for (const override of repositoryConfig.overrides) {
    if (matches(path, override.files) && !matches(path, override.excludeFiles)) {
      Object.assign(rules, override.rules);
    }
  }

  return Object.fromEntries(
    checked.filter((rule) => rule in rules).map((rule) => [rule, rules[rule]]),
  );
}

const cases = [
  {
    path: "apps/tui/src/print.ts",
    rejected: `const tty = process.stderr.isTTY;
const plain = process.env["NO_COLOR"];
const ci = env.CI;
import { useKeyboard } from "@opentui/solid";
import { createKeymap } from "@opentui/keymap";
import { encode } from "./lib/program-status.ts";
import { encodeResume } from "../lib/program-resume.ts";
interface Turn { readonly created_at: string }`,
    rejectedLines: [1, 2, 3, 4, 5, 6, 7, 8],
    accepted: `const rich = mode.stderr.rich;
const home = process.env["NYTE_HOME"];
import { render } from "@opentui/solid";
import { readProgramStatus } from "./lib/program-status.ts";
import { createProgramReports } from "./lib/program-reports.ts";
import { takeResumeToken } from "./lib/program-resume.ts";
interface Turn { readonly createdAt: string; readonly "x-y": string }`,
  },
  {
    path: "apps/tui/src/cli/mode.ts",
    rejected: "",
    rejectedLines: [],
    accepted: `const tty = terminal.stdin.isTTY === true;
const noColor = env["NO_COLOR"];`,
  },
  {
    path: "apps/tui/src/app/keys.ts",
    rejected: "",
    rejectedLines: [],
    accepted: `import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui";`,
  },
  {
    path: "apps/tui/src/ui/screen.tsx",
    rejected: `import { readFileSync } from "node:fs";
import open from "open";
const cwd = process.cwd();
const reply = fetch("https://example.com");
import { useKeyHandler } from "@opentui/solid";`,
    rejectedLines: [1, 2, 3, 4, 5],
    accepted: `import { createSignal } from "solid-js";
import { useTerminalDimensions } from "@opentui/solid";
const timer = setTimeout(() => {}, 80);`,
  },
  {
    path: "apps/tui/src/model/reduce.ts",
    rejected: `const at = Date.now();
const id = crypto.randomUUID();
const roll = Math.random();
const timer = setTimeout(() => {}, 10);
const home = process.env["HOME"];`,
    rejectedLines: [1, 2, 3, 4, 5],
    accepted: `const started = Date.parse(run.created_at);
const at = msg.now;
const id = msg.chat;`,
  },
  {
    path: "apps/tui/e2e/interactions.ts",
    rejected: `import { setTimeout as sleep } from "node:timers/promises";
await Bun.sleep(100);
setTimeout(() => {}, 100);`,
    rejectedLines: [1, 2, 3],
    accepted: `await qa.sees("Working");
await qa.expect("the title changed", () => title === "Nyte");`,
  },
];

await test("the TUI's lint overrides reject what its AGENTS.md used to ask for, and accept the owners", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nyte-tui-lint-"));

  try {
    for (const [index, { path, rejected, rejectedLines, accepted }] of cases.entries()) {
      const rules = rulesFor(path);
      const config = join(directory, `${String(index)}.json`);

      await writeFile(
        config,
        JSON.stringify({
          plugins: ["eslint", "typescript"],
          jsPlugins: [codePlugin],
          categories: { correctness: "off" },
          rules,
        }),
      );

      for (const { kind, source, expected } of [
        { kind: "rejected", source: rejected, expected: rejectedLines },
        { kind: "accepted", source: accepted, expected: [] },
      ]) {
        const file = join(
          directory,
          `${String(index)}-${kind}${path.endsWith(".tsx") ? ".tsx" : ".ts"}`,
        );

        await writeFile(file, source);
        const run = spawnSync(
          process.execPath,
          [oxlintBin, "--config", config, "-f", "json", file],
          {
            encoding: "utf8",
          },
        );

        equal(run.error, undefined);
        const lines = JSON.parse(run.stdout)
          .diagnostics.map((diagnostic) => diagnostic.labels[0]?.span.line ?? 0)
          .toSorted((left, right) => left - right);

        deepEqual(lines, expected, `${path} ${kind}`);
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
