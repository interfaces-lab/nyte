// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { CODE_LANGUAGES, lspLanguageId } from "./code-languages.ts";

const SERVED = [
  "go",
  "go.mod",
  "go.sum",
  "go.work",
  "typescript",
  "typescriptreact",
  "javascript",
  "javascriptreact",
  "rust",
  "c",
  "cpp",
  "objective-c",
  "objective-cpp",
  "swift",
  "python",
];

test("every language a language server is started for can be chosen, but Go's module files, which have no colours of their own", () => {
  const chosen = new Set(CODE_LANGUAGES.map((language) => lspLanguageId(language.id)));

  expect(SERVED.filter((id) => !chosen.has(id))).toEqual(["go.mod", "go.sum", "go.work"]);
});
