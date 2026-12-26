import { expect, test } from "vitest";
import { editorKeyCommand } from "./intellisense-keys.ts";

const chord = (
  key: string,
  code: string,
  mods: { alt?: boolean; ctrl?: boolean; meta?: boolean; shift?: boolean } = {},
) => ({
  key,
  code,
  altKey: mods.alt ?? false,
  ctrlKey: mods.ctrl ?? false,
  metaKey: mods.meta ?? false,
  shiftKey: mods.shift ?? false,
});

test("the language commands take VS Code's keys on the Mac", () => {
  expect(editorKeyCommand(chord(" ", "Space", { ctrl: true }), true)).toBe("triggerCompletion");
  expect(editorKeyCommand(chord("Escape", "Escape", { alt: true }), true)).toBe(
    "triggerCompletion",
  );
  expect(editorKeyCommand(chord(" ", "Space", { meta: true, shift: true }), true)).toBe(
    "triggerParameterHints",
  );
  expect(editorKeyCommand(chord("F12", "F12"), true)).toBe("goToDefinition");
  expect(editorKeyCommand(chord("F12", "F12", { shift: true }), true)).toBe("findReferences");
  expect(editorKeyCommand(chord("F12", "F12", { meta: true }), true)).toBe("goToImplementation");
  expect(editorKeyCommand(chord("F2", "F2"), true)).toBe("startRename");
  expect(editorKeyCommand(chord("F6", "F6", { shift: true }), true)).toBe("startRename");
  expect(editorKeyCommand(chord(".", "Period", { meta: true }), true)).toBe("openCodeActions");
  expect(editorKeyCommand(chord("Enter", "Enter", { alt: true }), true)).toBe("openCodeActions");
  expect(editorKeyCommand(chord("Ï", "KeyF", { alt: true, shift: true }), true)).toBe(
    "formatDocument",
  );
  expect(editorKeyCommand(chord("Ó", "KeyH", { alt: true, shift: true }), true)).toBe(
    "showCallHierarchy",
  );
  expect(editorKeyCommand(chord("F1", "F1"), true)).toBe("showHover");
});

test("off the Mac the primary modifier is Ctrl, and other chords pass through", () => {
  expect(editorKeyCommand(chord("F12", "F12", { ctrl: true }), false)).toBe("goToImplementation");
  expect(editorKeyCommand(chord(" ", "Space", { ctrl: true, shift: true }), false)).toBe(
    "triggerParameterHints",
  );
  expect(editorKeyCommand(chord("F12", "F12", { ctrl: true }), true)).toBeUndefined();
  expect(editorKeyCommand(chord("F12", "F12", { alt: true }), true)).toBeUndefined();
  expect(editorKeyCommand(chord("a", "KeyA", { meta: true }), true)).toBeUndefined();
  expect(editorKeyCommand(chord(" ", "Space"), true)).toBeUndefined();
});
