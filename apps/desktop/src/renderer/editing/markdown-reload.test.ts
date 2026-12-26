import { getSchema } from "@tiptap/core";
import { history, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { expect, test } from "vitest";
import { parseMarkdown } from "./markdown-parse.ts";
import { reloadTransaction } from "./markdown-reload.ts";
import { markdownExtensions } from "./markdown-schema.ts";
import { markdownOrigin, serializeMarkdown } from "./markdown-serialize.ts";

const schema = getSchema(markdownExtensions);

function opened(text: string, caretAfter: string): EditorState {
  const doc = schema.nodeFromJSON(parseMarkdown(text).content);
  let caret = 0;

  doc.descendants((node, position) => {
    const at = node.isText ? (node.text ?? "").indexOf(caretAfter) : -1;

    if (at >= 0) caret = position + at + caretAfter.length;
  });

  return EditorState.create({
    doc,
    plugins: [history()],
    selection: TextSelection.create(doc, caret),
  });
}

function reload(state: EditorState, text: string): { state: EditorState; doc: ProseMirrorNode } {
  const doc = schema.nodeFromJSON(parseMarkdown(text).content);

  return { state: state.apply(reloadTransaction(state, doc)), doc };
}

const beforeCaret = (state: EditorState): string =>
  state.selection.$from.parent.textBetween(0, state.selection.$from.parentOffset);

test.each([
  ["above", "New\n\n# Title\n\nOne two\n\n- a\n- b\n"],
  ["below", "# Title\n\nOne two\n\n- a\n- b\n- c\n"],
  ["in the same line", "# Title\n\nOne two three\n\n- a\n- b\n"],
])("a change %s leaves the caret in its text, and is saved as it is", (_, text) => {
  const { state, doc } = reload(opened("# Title\n\nOne two\n\n- a\n- b\n", "One"), text);

  expect(beforeCaret(state)).toBe("One");
  expect(state.doc.eq(doc)).toBe(true);
  expect(serializeMarkdown(state.doc, markdownOrigin(state.doc, parseMarkdown(text).layout))).toBe(
    text,
  );
});

test("undo takes back what was typed here, and leaves a change from elsewhere", () => {
  const start = opened("One\n\nTwo\n", "Two");
  const typed = start.apply(start.tr.insertText(" mine"));
  const { state } = reload(typed, "Zero\n\nOne\n\nTwo mine\n");
  let after = state;

  undo(state, (transaction) => {
    after = state.apply(transaction);
  });
  expect(after.doc.textBetween(0, after.doc.content.size, "\n")).toBe("Zero\nOne\nTwo");
});
