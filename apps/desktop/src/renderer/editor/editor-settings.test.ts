// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { editorSettings, mergeWordWrap, migrateEditorSettings } from "./editor-settings.ts";

test("the switches Nyte Code and the Editor tab kept apart move into the one store both read", () => {
  localStorage.setItem("nyte.desktop.code.line-numbers.v1", "false");
  localStorage.setItem("nyte.desktop.code.word-wrap.v1", "false");
  localStorage.setItem("nyte.desktop.editor.git-blame.v1", "true");
  localStorage.setItem("nyte.desktop.editor.outline.v1", "not json");

  migrateEditorSettings(localStorage);

  expect(JSON.parse(localStorage.getItem("nyte.desktop.editor.v1") ?? "")).toEqual({
    lineNumbers: false,
    wordWrap: false,
    gitBlame: true,
  });
  expect(localStorage.getItem("nyte.desktop.code.line-numbers.v1")).toBeNull();
  expect(localStorage.getItem("nyte.desktop.editor.outline.v1")).toBeNull();
  expect(editorSettings.lineNumbers.get()).toBe(false);
  expect(editorSettings.wordWrap.get()).toBe(false);
  expect(editorSettings.gitBlame.get()).toBe(true);
  expect(editorSettings.outline.get()).toBe(true);

  localStorage.setItem("nyte.desktop.code.line-numbers.v1", "true");
  migrateEditorSettings(localStorage);
  editorSettings.outline.set(false);

  expect(editorSettings.lineNumbers.get()).toBe(false);
  expect(JSON.parse(localStorage.getItem("nyte.desktop.editor.v1") ?? "")).toEqual({
    lineNumbers: false,
    wordWrap: false,
    gitBlame: true,
    outline: false,
  });
});

test("word wrap starts from the chat's code block switch when only that was set, and the editor's wins", () => {
  localStorage.clear();
  localStorage.setItem("nyte:appearance:v1", JSON.stringify({ codeBlockWordWrap: false }));

  const editor = (): unknown => JSON.parse(localStorage.getItem("nyte.desktop.editor.v1") ?? "{}");

  mergeWordWrap(localStorage);
  expect(editor()).toEqual({ wordWrap: false });

  localStorage.setItem(
    "nyte.desktop.editor.v1",
    JSON.stringify({ wordWrap: true, outline: false }),
  );
  mergeWordWrap(localStorage);
  expect(editor()).toEqual({ wordWrap: true, outline: false });
});
