import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

const FOLDER = "/nyte-code-engine-test";
const PATH = "packages/sdk/src/server/extensions.ts";
const PARTIAL = "Partial. Not checked: apps/web/public/twin.js (over 512 KiB).";

const KNOWN = [
  `export function extensionHost(): number {${PATH}:1`,
  `export const made = extensionHost();${PATH}:4`,
];

const REFERENCES = {
  first: { rows: KNOWN, says: ["Finding more…"] },
  title: ["References to extensionHost3"],
  rows: [...KNOWN, "const extensions = extensionHost([packages/agent/src/main.ts:72"],
  note: [PARTIAL],
  selected: { row: KNOWN[1], highlighted: true, moved: false },
};

test("the editor asks the language server for the outline and the references it knows, the server for the references it missed, the code engine for a rename and the problems of the open files, keeps the selected reference in its place while others are added, shows what an answer left unchecked, and says it is checking once a check has run for a second", async () => {
  const output = await testRenderer(new URL("./code-engine.browser-test.tsx", import.meta.url));

  expect(output).toEqual({
    outline: ["extensionHost, function, line 1", "made, constant, line 4"],
    engine: ["code.references", "code.rename", "code.check"],
    references: { below: REFERENCES, above: REFERENCES },
    referencesAsked: [1, 4, 34].map((line) => ({ folder: FOLDER, path: PATH, line, column: 19 })),
    unavailable: "Couldn’t find referencestypescript can’t list the uses of a name",
    partial: {
      note: "Renames 3 places in 2 files. Check first: apps/web/public/twin.js (over 512 KiB).apps/web/public/twin.js",
      actions: ["apps/web/public/twin.js", "Rename Anyway", "Cancel"],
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
      note: ["Partial. Not checked: notes.rs (rust-analyzer can’t list problems when asked)."],
      asked: [{ folder: FOLDER, paths: [PATH], severity: "hint" }],
    },
    language: ["textDocument/documentSymbol", "textDocument/references"],
  });
});
