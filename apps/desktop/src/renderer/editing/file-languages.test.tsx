// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { codeLanguage } from "./code-languages.ts";
import { chooseFileLanguage, moveFileLanguages, useFileLanguage } from "./file-languages.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const PATHS = [
  "/repo/a.conf",
  "/repo/c.conf",
  "/repo/dir/b.conf",
  "/repo/lib/b.conf",
  "/repo/dirt.conf",
];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const path of PATHS) chooseFileLanguage(path, undefined);
  document.body.innerHTML = "";
});

function Language({ path }: { readonly path: string }): ReactElement {
  return <li>{useFileLanguage(path)?.id ?? "by name"}</li>;
}

test("a chosen language moves with its file, and with the files of a folder that moves", () => {
  const root = createRoot(document.body.appendChild(document.createElement("ul")));

  chooseFileLanguage("/repo/a.conf", codeLanguage("json"));
  chooseFileLanguage("/repo/dir/b.conf", codeLanguage("yaml"));
  chooseFileLanguage("/repo/dirt.conf", codeLanguage("toml"));
  moveFileLanguages("/repo/a.conf", "/repo/c.conf");
  moveFileLanguages("/repo/dir", "/repo/lib");
  act(() => root.render(PATHS.map((path) => <Language key={path} path={path} />)));

  expect([...document.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
    "by name",
    "json",
    "by name",
    "yaml",
    "toml",
  ]);
  act(() => root.unmount());
});
