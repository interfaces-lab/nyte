// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { TextDocument } from "@nyte-ai/ui/diffs/edit";
import type { EditorSelection, Range, TextEdit } from "@nyte-ai/ui/diffs/edit";
import { describe, expect, test } from "vitest";
import { createEditorCommands } from "./editor-commands.ts";
import type { CommandEditor } from "./editor-commands.ts";

type Direction = "none" | "backward" | "forward";

function caret(line: number, character: number): EditorSelection {
  return { start: { line, character }, end: { line, character }, direction: 0 };
}

function fakeEditor(text: string, selections: EditorSelection[]) {
  const document = new TextDocument("file:///a.ts", text);
  let current = selections;

  const editor: CommandEditor & {
    readonly document: TextDocument;
    readonly selections: () => EditorSelection[];
  } = {
    document,
    selections: () => current,
    getEditState: () => ({ document }),
    getViewState: () => ({ selections: current }),
    applyEdits: (edits: TextEdit[]) => {
      document.applyEdits(edits, true, current);
    },
    setSelections: (next: (Range & { direction: Direction })[]) => {
      current = next.map((selection) => ({
        start: selection.start,
        end: selection.end,
        direction:
          selection.direction === "backward" ? -1 : selection.direction === "forward" ? 1 : 0,
      }));
    },
  };

  return editor;
}

function press(target: HTMLElement, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, composed: true, ...init });

  target.dispatchEvent(event);

  return event;
}

function setup(text: string, selections: EditorSelection[], platform = "darwin") {
  const editor = fakeEditor(text, selections);
  const runCommand = createEditorCommands(platform);
  const content = document.createElement("div");

  content.contentEditable = "true";
  document.body.append(content);
  const taken: boolean[] = [];

  content.addEventListener("keydown", (event) => {
    taken.push(runCommand(event, editor));
  });

  return { editor, content, runCommand, taken };
}

describe("editor commands", () => {
  test("⇧⌘K deletes the line as one undo step that restores the caret", () => {
    const { editor, content, taken } = setup("one\ntwo\nthree", [caret(1, 2)]);

    press(content, "K", { code: "KeyK", metaKey: true, shiftKey: true });

    expect(taken).toEqual([true]);
    expect(editor.document.getText()).toBe("one\nthree");
    expect(editor.selections()).toEqual([caret(1, 2)]);

    const undone = editor.document.undo();

    expect(editor.document.getText()).toBe("one\ntwo\nthree");
    expect(undone?.[1]).toEqual([caret(1, 2)]);
    expect(editor.document.redo()?.[1]).toEqual([caret(1, 2)]);
  });

  test("the primary modifier follows the platform", () => {
    const mac = setup("foo foo", [caret(0, 1)], "darwin");

    press(mac.content, "d", { code: "KeyD", ctrlKey: true });
    press(mac.content, "d", { code: "KeyD", metaKey: true });
    expect(mac.taken).toEqual([false, true]);

    const windows = setup("foo foo", [caret(0, 1)], "win32");

    press(windows.content, "d", { code: "KeyD", ctrlKey: true });
    expect(windows.taken).toEqual([true]);
  });

  test("⌘D grows a whole-word chain from a bare caret", () => {
    const { editor, content } = setup("foo foobar foo", [caret(0, 1)]);

    press(content, "d", { code: "KeyD", metaKey: true });
    press(content, "d", { code: "KeyD", metaKey: true });

    expect(editor.selections().map((selection) => selection.start.character)).toEqual([0, 11]);
  });

  test("a key the Mac types as another character still matches by its code", () => {
    const { editor, content, taken } = setup("a\nb", [
      { ...caret(0, 0), end: { line: 1, character: 1 }, direction: 1 },
    ]);

    press(content, "ˆ", { code: "KeyI", altKey: true, shiftKey: true });

    expect(taken).toEqual([true]);
    expect(editor.selections()).toEqual([caret(0, 1), caret(1, 1)]);
  });

  test("join lines is ⌃J on the Mac and ⌃⇧J on Linux", () => {
    const mac = setup("a\nb", [caret(0, 0)], "darwin");

    press(mac.content, "j", { code: "KeyJ", ctrlKey: true });
    expect(mac.editor.document.getText()).toBe("a b");

    const linux = setup("a\nb", [caret(0, 0)], "linux");

    press(linux.content, "j", { code: "KeyJ", ctrlKey: true });
    press(linux.content, "J", { code: "KeyJ", ctrlKey: true, shiftKey: true });
    expect(linux.taken).toEqual([false, true]);
  });

  test("⌥ twice and held adds a caret with ↓, and a single ⌥ after doesn't", () => {
    const { editor, content, taken } = setup("abc\nabc\nabc", [caret(0, 2)]);

    press(content, "Alt", { altKey: true });
    press(content, "Alt", { altKey: true });
    press(content, "ArrowDown", { altKey: true });

    expect(editor.selections()).toEqual([caret(0, 2), caret(1, 2)]);
    press(content, "Alt", { altKey: true });
    press(content, "ArrowDown", { altKey: true });
    expect(taken).toEqual([false, false, true, false, false]);
  });

  test("keys from outside the editor's text are left alone", () => {
    const { editor, runCommand } = setup("one\ntwo", [caret(0, 0)]);
    const input = document.createElement("input");

    document.body.append(input);
    let taken = true;

    input.addEventListener("keydown", (event) => {
      taken = runCommand(event, editor);
    });
    press(input, "K", { code: "KeyK", metaKey: true, shiftKey: true });

    expect(taken).toBe(false);
    expect(editor.document.getText()).toBe("one\ntwo");
  });
});
