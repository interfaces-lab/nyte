import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

const FOLDER = "/nyte-code-engine-test";
const PATH = "packages/sdk/src/server/extensions.ts";
const PARTIAL = "Partial. Not checked: apps/web/public/twin.js (over 512 KiB).";

test("the editor asks the code engine for the outline, references, a rename and the problems of the open files, shows what an answer left unchecked, and says it is checking once a check has run for a second", async () => {
  const output = await testRenderer(new URL("./code-engine.browser-test.tsx", import.meta.url));

  expect(output).toEqual({
    outline: ["extensionHost, function, line 1", "made, constant, line 4"],
    symbols: { folder: FOLDER, path: PATH },
    references: {
      title: ["References to extensionHost3"],
      rows: [
        "const extensions = extensionHost([packages/agent/src/main.ts:72",
        `export function extensionHost(): number {${PATH}:1`,
        `export const made = extensionHost();${PATH}:4`,
      ],
      note: [PARTIAL],
    },
    referencesAsked: [
      { folder: FOLDER, path: PATH, line: 1, column: 19 },
      { folder: FOLDER, path: PATH, line: 4, column: 19 },
    ],
    finding: "Finding references…",
    unavailable: "Cannot find referencestypescript has no referencesProvider",
    partial: {
      note: `${PARTIAL} Renames 3 places in 2 files. Uses in what was not checked keep the old name.`,
      actions: ["Rename Anyway", "Cancel"],
      text: "export function extensionHost(): number {",
      asked: [{ folder: FOLDER, path: PATH, line: 1, column: 19, new_name: "host" }],
    },
    renamed: {
      lines: ["export function host(): number {", "export const made = host();"],
      asked: [
        { folder: FOLDER, path: PATH, line: 1, column: 19, new_name: "host" },
        {
          folder: FOLDER,
          path: PATH,
          line: 1,
          column: 19,
          new_name: "host",
          expect: "3f2a9c0d1b7e4a55",
          partial: true,
        },
      ],
    },
    undone: ["export function extensionHost(): number {", "export const made = extensionHost();"],
    problems: {
      opened: { rows: [], status: [] },
      checking: { status: "Checking open files…", rows: [] },
      status: [],
      rows: [`warning: 'made' is declared but its value is never read., ${PATH}:4:14`],
      note: ["Partial. Not checked: notes.rs (rust-analyzer has no diagnosticProvider)."],
      asked: [{ folder: FOLDER, paths: [PATH], severity: "hint" }],
    },
    language: [],
  });
});
