import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import { getSchema, getTextBetween, getTextSerializersFromSchema } from "@tiptap/core";
import { closeHistory, history, redo, undo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import type { Transaction } from "@tiptap/pm/state";
import type { MentionFile } from "../lib/use-folder-files.ts";
import {
  clearComposerHistory,
  ComposerDocument,
  ComposerHardBreak,
  ComposerParagraph,
  ComposerReference,
  ComposerText,
  composerCompletion,
  composerReferences,
  composerReferencesPlugin,
  composerSubmission,
  deleteComposerReference,
  expandComposerClipboard,
  insertComposerReference,
  pasteComposerText,
  readComposerDocument,
  refreshComposerReferences,
  restoreComposerDocument,
  selectComposerRange,
} from "./draft-document.ts";
import { referenceLabel, referenceText } from "../shared/message-references.ts";
import type { MessageReference } from "../shared/message-references.ts";

const file: MentionFile = {
  kind: "file",
  path: "/project/a file.ts",
  url: "file:///project/a%20file.ts",
  displayPath: "a file.ts",
  label: "a file.ts",
};

const folder: MentionFile = {
  kind: "folder",
  path: "/project/src/",
  url: "file:///project/src/",
  displayPath: "src/",
  label: "src/",
};

const fileReference: MessageReference = { kind: "file", file };

const skillReference: MessageReference = {
  kind: "skill",
  name: "review",
  path: "/home/me/.agents/skills/review/SKILL.md",
};

const schema = getSchema([
  ComposerDocument,
  ComposerParagraph,
  ComposerText,
  ComposerHardBreak,
  ComposerReference,
]);

function selectedText(state: EditorState): string {
  return getTextBetween(state.doc, state.selection, {
    textSerializers: getTextSerializersFromSchema(schema),
  });
}

function composer(files: readonly MentionFile[] = [file, folder]) {
  const catalog = new Map(files.map((each) => [each.url, each]));

  let state = EditorState.create({
    schema,
    plugins: [composerReferencesPlugin(catalog), history({ newGroupDelay: 300 })],
  });

  const dispatch = (tr: Transaction): void => {
    state = state.apply(tr);
  };

  const update = (edit: (tr: Transaction) => Transaction): void => dispatch(edit(state.tr));
  const text = () => readComposerDocument(state).text;
  const labels = () => composerReferences(state.doc).map(referenceLabel);

  const restore = (draft: string, caret = draft.length) =>
    update((tr) =>
      restoreComposerDocument(tr, { text: draft, selectionStart: caret, selectionEnd: caret }),
    );

  const discover = (next: readonly MentionFile[]) => {
    catalog.clear();

    for (const each of next) catalog.set(each.url, each);
    update((tr) => refreshComposerReferences(tr, catalog));
  };

  return {
    get state() {
      return state;
    },
    dispatch,
    update,
    text,
    labels,
    restore,
    discover,
    clearHistory: () => {
      state = clearComposerHistory(state);
    },
  };
}

describe("composer document", () => {
  it("reports collapsed and backward ranges across a long draft with chips, line breaks and emoji", () => {
    const editor = composer();
    const prefix = `Paragraph 👋 ${"long text ".repeat(120)} @${file.url}\n\n`.repeat(24);
    const draft = `${prefix}finish /rev`;
    editor.restore(draft);
    const document = readComposerDocument(editor.state);
    expect(document).toEqual({
      text: draft,
      selectionStart: draft.length,
      selectionEnd: draft.length,
    });
    expect(composerCompletion(editor.state)).toEqual({
      kind: "/",
      query: "rev",
      start: prefix.length + "finish ".length,
      end: draft.length,
    });
    expect(composerReferences(editor.state.doc)).toHaveLength(24);
    const start = "Paragraph 👋 ".length;
    const end = prefix.length + "finish".length;
    editor.update((tr) => selectComposerRange(tr, end, start));
    expect(editor.state.selection.head < editor.state.selection.anchor).toBe(true);
    expect(selectedText(editor.state)).toBe(draft.slice(start, end));
    const ranged = readComposerDocument(editor.state);
    expect(ranged).toEqual({ text: draft, selectionStart: start, selectionEnd: end });
    expect(composerCompletion(editor.state)).toBeUndefined();
    editor.update((tr) => tr.insertText("replacement"));
    expect(readComposerDocument(editor.state)).toEqual({
      text: `${draft.slice(0, start)}replacement${draft.slice(end)}`,
      selectionStart: start + "replacement".length,
      selectionEnd: start + "replacement".length,
    });
    expect(composerReferences(editor.state.doc)).toEqual([]);
  });

  it("counts element carets on either side of chips and trailing line breaks", () => {
    const editor = composer();
    const draft = `👋 @${file.url}\n\n`;
    editor.restore(draft);

    for (const offset of [0, "👋 ".length, "👋 @".length + file.url.length, draft.length]) {
      editor.update((tr) => selectComposerRange(tr, offset));
      expect(readComposerDocument(editor.state)).toEqual({
        text: draft,
        selectionStart: offset,
        selectionEnd: offset,
      });
    }

    editor.restore("");
    expect(readComposerDocument(editor.state)).toEqual({
      text: "",
      selectionStart: 0,
      selectionEnd: 0,
    });
    expect(composerCompletion(editor.state)).toBeUndefined();
  });

  it("restores every chip kind from a draft string with the caret where it was left", () => {
    const editor = composer();
    const draft = `Compare @${file.url}\nwith [$review](${skillReference.path}) and @current-conversation now`;
    editor.restore(draft, 8);
    expect(editor.text()).toBe(draft);
    expect(editor.labels()).toEqual(["a file.ts", "/review", "Current conversation"]);
    expect(readComposerDocument(editor.state)).toEqual({
      text: draft,
      selectionStart: 8,
      selectionEnd: 8,
    });
    expect(composerReferences(editor.state.doc)[1]).toEqual(skillReference);
  });

  it("does not complete a token the user is still typing, but does once a delimiter arrives", () => {
    const editor = composer([]);
    editor.restore("");
    editor.update((tr) => tr.insertText("look at @file:///project/new.ts"));
    expect(editor.labels()).toEqual([]);
    expect(composerCompletion(editor.state)).toBeUndefined();
    editor.update((tr) => tr.insertText(" "));
    expect(editor.labels()).toEqual(["new.ts"]);
    expect(editor.text()).toBe("look at @file:///project/new.ts ");
    const document = readComposerDocument(editor.state);
    expect(document.selectionStart).toBe(document.text.length);
  });

  it("completes a pasted token at once and chips a known file even before its delimiter", () => {
    const editor = composer();
    editor.restore("");
    editor.update((tr) => tr.insertText(`see @${folder.url}`));
    expect(editor.labels()).toEqual(["src/"]);
    editor.update((tr) => pasteComposerText(tr, " @file:///project/x.ts"));
    expect(editor.labels()).toEqual(["src/", "x.ts"]);
  });

  it("copies a selected mention as its URL and removes it atomically with Backspace", () => {
    const editor = composer();
    editor.restore(`use @${file.url} today`);
    editor.update((tr) => selectComposerRange(tr, 4, 5 + file.url.length));
    expect(selectedText(editor.state)).toBe(`@${file.url}`);
    editor.update((tr) => {
      selectComposerRange(tr, 5 + file.url.length);
      assert.ok(deleteComposerReference(tr, -1));

      return closeHistory(tr);
    });
    expect(editor.text()).toBe("use  today");
  });

  it("places a file at the mention trigger as one undoable edit, and forgets history after a restore", () => {
    const editor = composer();
    editor.restore("Compare @a with the old version");
    editor.update((tr) => closeHistory(insertComposerReference(tr, fileReference, 8, 10)));
    expect(editor.text()).toBe(`Compare @${file.url}  with the old version`);
    expect(editor.labels()).toEqual(["a file.ts"]);
    const caret = 8 + file.url.length + 2;
    expect(readComposerDocument(editor.state)).toMatchObject({
      selectionStart: caret,
      selectionEnd: caret,
    });
    undo(editor.state, editor.dispatch);
    expect(editor.text()).toBe("Compare @a with the old version");
    redo(editor.state, editor.dispatch);
    expect(editor.labels()).toEqual(["a file.ts"]);
    editor.restore("another pane's draft");
    editor.clearHistory();
    undo(editor.state, editor.dispatch);
    expect(editor.text()).toBe("another pane's draft");
  });

  it.each(["before", "after"])(
    "refreshes discovered file chips with the caret %s the chip",
    (side) => {
      const editor = composer([]);
      const draft = `Review @${file.url} carefully`;
      const caret = side === "before" ? "Review ".length : draft.length;
      editor.restore(draft, caret);
      expect(editor.labels()).toEqual(["a file.ts"]);
      editor.discover([file]);
      expect(editor.text()).toBe(draft);
      expect(composerReferences(editor.state.doc)).toEqual([fileReference]);
      expect(readComposerDocument(editor.state)).toMatchObject({
        selectionStart: caret,
        selectionEnd: caret,
      });
    },
  );

  it("snaps a restored offset inside a chip to its boundary instead of editing its token", () => {
    const editor = composer();
    editor.restore(`Review @${file.url}`, 12);
    expect(readComposerDocument(editor.state)).toMatchObject({
      selectionStart: 8 + file.url.length,
      selectionEnd: 8 + file.url.length,
    });
    editor.update((tr) => tr.insertText(" next"));
    expect(editor.text()).toBe(`Review @${file.url} next`);
  });

  it("unwraps a restored clipboard chip to its body on submit", () => {
    const body = "one\ntwo\nthree\nfour";
    const clipboard = { kind: "clipboard", body } as const;
    const token = referenceText(clipboard);
    const editor = composer();
    editor.restore(token);
    expect(editor.labels()).toEqual(["Clipboard (4 lines)"]);
    expect(editor.text()).toBe(token);
    expect(composerSubmission(editor.state.doc)).toEqual({
      text: token,
      references: [clipboard],
      parts: [{ kind: "text", text: body }],
    });
  });

  it("submits file and skill chips as reference and skill parts between trimmed text", () => {
    const editor = composer();
    editor.restore(` ${referenceText(skillReference)} the diff in @${file.url} \n\nthanks `);

    expect(composerSubmission(editor.state.doc).parts).toEqual([
      { kind: "skill", name: "review", location: skillReference.path },
      { kind: "text", text: " the diff in " },
      { kind: "reference", path: file.path },
      { kind: "text", text: " \n\nthanks" },
    ]);
  });

  describe("pasting a clipboard chip's text again", () => {
    const body = "one\ntwo\nthree";
    const clipboard = { kind: "clipboard", body } as const;

    function pasted() {
      const editor = composer();
      editor.restore("see ");
      editor.update((tr) => closeHistory(insertComposerReference(tr, clipboard)));

      return editor;
    }

    function pasteAgain(editor: ReturnType<typeof composer>, text = body): boolean {
      const tr = expandComposerClipboard(editor.state.tr, text);

      if (tr !== undefined) editor.dispatch(closeHistory(tr));

      return tr !== undefined;
    }

    it("shows the text in the chip's place, after the space that follows it, and undo brings the chip back", () => {
      const editor = pasted();
      expect(editor.labels()).toEqual(["Clipboard (3 lines)"]);

      expect(pasteAgain(editor)).toBe(true);
      expect(editor.labels()).toEqual([]);
      expect(readComposerDocument(editor.state)).toEqual({
        text: `see ${body} `,
        selectionStart: `see ${body} `.length,
        selectionEnd: `see ${body} `.length,
      });

      undo(editor.state, editor.dispatch);
      expect(editor.labels()).toEqual(["Clipboard (3 lines)"]);
    });

    it("shows the text with the cursor right after the chip", () => {
      const editor = pasted();
      editor.update((tr) => tr.delete(tr.selection.from - 1, tr.selection.from));

      expect(pasteAgain(editor)).toBe(true);
      expect(editor.text()).toBe(`see ${body}`);
    });

    it("keeps the chip when the paste is other text, or the cursor has moved on", () => {
      const editor = pasted();
      expect(pasteAgain(editor, `${body}\nfour`)).toBe(false);

      editor.update((tr) => tr.insertText("and "));
      expect(pasteAgain(editor)).toBe(false);
      expect(editor.labels()).toEqual(["Clipboard (3 lines)"]);
    });

    it("copies the chip as its text, plain and as HTML", () => {
      const editor = pasted();
      editor.update((tr) => selectComposerRange(tr, 0, editor.text().length));

      expect(selectedText(editor.state)).toBe(`see ${body} `);
      expect(
        schema.nodes["composerReference"]?.spec.toDOM?.(
          schema.nodes["composerReference"].create({ reference: clipboard }),
        ),
      ).toEqual(["span", body]);
    });
  });
});
