import { completionTrigger } from "@nyte-ai/sdk/view";
import type { ComposerDocumentState, CompletionTrigger } from "@nyte-ai/sdk/view";
import { combineTransactionSteps, Extension, getChangedRanges, Node } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { history, redo, undo } from "@tiptap/pm/history";
import { Fragment } from "@tiptap/pm/model";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, Plugin, TextSelection } from "@tiptap/pm/state";
import type { Command, Transaction } from "@tiptap/pm/state";
import { Value } from "typebox/value";
import type { ContentPart, MessageReference } from "./message-references.ts";
import type { MentionFile } from "../feeds/use-folder-files.ts";
import {
  messageParts,
  messageReferenceSchema,
  referencePart,
  referenceText,
} from "./message-references.ts";

export const COMPOSER_RESTORE = "composerRestore";

const REFERENCE = "composerReference";

const HARD_BREAK = "hardBreak";

export function composerReference(node: ProseMirrorNode): MessageReference | undefined {
  const reference: unknown = node.attrs["reference"];

  return node.type.name === REFERENCE && Value.Check(messageReferenceSchema, reference)
    ? reference
    : undefined;
}

function leafText(node: ProseMirrorNode): string {
  if (node.text !== undefined) return node.text;
  if (node.type.name === HARD_BREAK) return "\n";
  const reference = composerReference(node);

  return reference === undefined ? "" : referenceText(reference);
}

function copiedText(node: ProseMirrorNode): string {
  const reference = composerReference(node);

  return reference?.kind === "clipboard" ? reference.body : leafText(node);
}

export const ComposerDocument = Node.create({ name: "doc", topNode: true, content: "paragraph" });

export const ComposerParagraph = Node.create<{ readonly HTMLAttributes: Record<string, string> }>({
  name: "paragraph",
  group: "block",
  content: "inline*",
  addOptions: () => ({ HTMLAttributes: {} }),
  parseHTML: () => [{ tag: "p" }],
  renderHTML() {
    return ["p", this.options.HTMLAttributes, 0];
  },
});

export const ComposerText = Node.create({ name: "text", group: "inline" });

export const ComposerHardBreak = Node.create({
  name: HARD_BREAK,
  inline: true,
  group: "inline",
  selectable: false,
  linebreakReplacement: true,
  parseHTML: () => [{ tag: "br" }],
  renderHTML: () => ["br"],
  renderText: () => "\n",
});

export const ComposerReference = Node.create({
  name: REFERENCE,
  inline: true,
  group: "inline",
  atom: true,
  selectable: false,
  addAttributes: () => ({ reference: { default: null, rendered: false } }),
  renderHTML: ({ node }) => ["span", copiedText(node)],
  renderText: ({ node }) => copiedText(node),
});

export function deleteComposerReference(tr: Transaction, direction: -1 | 1): boolean {
  const cursor = tr.selection instanceof TextSelection ? tr.selection.$cursor : null;
  const node = direction < 0 ? cursor?.nodeBefore : cursor?.nodeAfter;

  if (cursor === null || node?.type.name !== REFERENCE) return false;
  const from = direction < 0 ? cursor.pos - node.nodeSize : cursor.pos;
  tr.delete(from, from + node.nodeSize);

  return true;
}

export const ComposerEditing = Extension.create({
  name: "composerEditing",
  priority: 1000,
  addProseMirrorPlugins: () => [history({ newGroupDelay: 300 })],
  addKeyboardShortcuts() {
    const run = (command: Command) => (): boolean =>
      this.editor.commands.command(({ state, dispatch }) => command(state, dispatch));

    const lineBreak = (): boolean =>
      this.editor.commands.command(({ tr }) => {
        tr.replaceSelectionWith(tr.doc.type.schema.nodes[HARD_BREAK].create()).scrollIntoView();

        return true;
      });

    return {
      Enter: lineBreak,
      "Shift-Enter": lineBreak,
      "Mod-Enter": lineBreak,
      Backspace: () => this.editor.commands.command(({ tr }) => deleteComposerReference(tr, -1)),
      Delete: () => this.editor.commands.command(({ tr }) => deleteComposerReference(tr, 1)),
      "Mod-z": run(undo),
      "Shift-Mod-z": run(redo),
      "Mod-y": run(redo),
    };
  },
});

export interface ComposerSubmission {
  readonly text: string;
  readonly references: readonly MessageReference[];
  readonly parts: readonly ContentPart[];
}

export interface ComposerCompletion extends CompletionTrigger {
  readonly start: number;
  readonly end: number;
}

function draftText(doc: ProseMirrorNode): string {
  return doc.textBetween(0, doc.content.size, "", leafText);
}

export function composerReferences(doc: ProseMirrorNode): readonly MessageReference[] {
  const references: MessageReference[] = [];
  doc.descendants((node) => {
    const reference = composerReference(node);

    if (reference !== undefined) references.push(reference);
  });

  return references;
}

export function composerSubmission(doc: ProseMirrorNode): ComposerSubmission {
  const parts: ContentPart[] = [];
  let text = "";

  const flush = (): void => {
    if (text !== "") parts.push({ kind: "text", text });
    text = "";
  };

  doc.child(0).forEach((node) => {
    const reference = composerReference(node);
    const part = reference === undefined ? undefined : referencePart(reference);

    if (part === undefined) text += leafText(node);
    else if (part?.kind === "text") text += part.text;
    else if (part !== null) {
      flush();
      parts.push(part);
    }
  });
  flush();

  const first = parts.at(0);
  const last = parts.at(-1);

  return {
    text: draftText(doc),
    references: composerReferences(doc),
    parts: parts.flatMap((part): readonly ContentPart[] => {
      if (part.kind !== "text") return [part];
      const start = part === first ? part.text.trimStart() : part.text;
      const trimmed = part === last ? start.trimEnd() : start;

      return trimmed === "" ? [] : [{ kind: "text", text: trimmed }];
    }),
  };
}

function draftOffset(doc: ProseMirrorNode, position: number): number {
  let offset = 0;
  let start = 1;

  for (const child of doc.child(0).children) {
    if (start >= position) break;
    offset +=
      child.text === undefined
        ? leafText(child).length
        : Math.min(child.text.length, position - start);
    start += child.nodeSize;
  }

  return offset;
}

function draftPosition(doc: ProseMirrorNode, offset: number): number {
  let remaining = Math.max(0, offset);
  let position = 1;

  for (const child of doc.child(0).children) {
    const size = leafText(child).length;

    if (remaining < size || (remaining === size && child.isText)) {
      return position + (child.isText ? remaining : Number(remaining > 0));
    }
    remaining -= size;
    position += child.nodeSize;
  }

  return position;
}

export function readComposerDocument(state: EditorState): ComposerDocumentState {
  return {
    text: draftText(state.doc),
    selectionStart: draftOffset(state.doc, state.selection.from),
    selectionEnd: draftOffset(state.doc, state.selection.to),
  };
}

export function composerCompletion(state: EditorState): ComposerCompletion | undefined {
  const cursor = state.selection instanceof TextSelection ? state.selection.$cursor : null;

  if (cursor === null) return undefined;
  const node = cursor.textOffset > 0 ? cursor.parent.child(cursor.index()) : cursor.nodeBefore;

  if (node?.text === undefined) return undefined;
  const offset = cursor.textOffset > 0 ? cursor.textOffset : node.text.length;
  const trigger = completionTrigger(node.text, offset);

  if (trigger === undefined || (trigger.kind === "@" && trigger.query.startsWith("file://"))) {
    return undefined;
  }
  const start = draftOffset(state.doc, cursor.pos) - offset;

  return { ...trigger, start: start + trigger.start, end: start + trigger.end };
}

export function selectComposerRange(tr: Transaction, start: number, end = start): Transaction {
  return tr.setSelection(
    TextSelection.create(tr.doc, draftPosition(tr.doc, start), draftPosition(tr.doc, end)),
  );
}

function draftContent(text: string): JSONContent[] {
  return text
    .split(/\r?\n/u)
    .flatMap((line, index) => [
      ...(index === 0 ? [] : [{ type: HARD_BREAK }]),
      ...(line === "" ? [] : [{ type: "text", text: line }]),
    ]);
}

function insertComposerContent(tr: Transaction, content: readonly JSONContent[]): Transaction {
  const end = tr.doc.content.size - 1;
  const from = Math.min(Math.max(tr.selection.from, 1), end);
  const to = Math.min(Math.max(tr.selection.to, 1), end);
  const fragment = Fragment.fromJSON(tr.doc.type.schema, content);
  tr.replaceWith(from, to, fragment);

  return tr.setSelection(TextSelection.create(tr.doc, from + fragment.size));
}

export function replaceComposerText(
  tr: Transaction,
  start: number,
  end: number,
  text: string,
): Transaction {
  return insertComposerContent(selectComposerRange(tr, start, end), draftContent(text));
}

export function pasteComposerText(tr: Transaction, text: string): Transaction {
  return insertComposerContent(tr, draftContent(text)).setMeta("paste", true);
}

export function restoreComposerDocument(
  tr: Transaction,
  document: ComposerDocumentState,
): Transaction {
  tr.replaceWith(
    1,
    tr.doc.content.size - 1,
    Fragment.fromJSON(tr.doc.type.schema, draftContent(document.text)),
  );

  return selectComposerRange(tr, document.selectionStart, document.selectionEnd).setMeta(
    COMPOSER_RESTORE,
    true,
  );
}

export function clearComposerHistory(state: EditorState): EditorState {
  return EditorState.create({ doc: state.doc, selection: state.selection, plugins: state.plugins });
}

export function insertComposerReference(
  tr: Transaction,
  reference: MessageReference,
  start?: number,
  end?: number,
): Transaction {
  if (start !== undefined) selectComposerRange(tr, start, end);

  return insertComposerContent(tr, [
    { type: REFERENCE, attrs: { reference } },
    { type: "text", text: " " },
  ]);
}

/**
 * Replaces the clipboard chip just before the cursor with its text when the chip holds `body`, so
 * pasting the same text twice shows it in full. One space may sit between the chip and the cursor.
 * Answers undefined when there is no such chip.
 */
export function expandComposerClipboard(tr: Transaction, body: string): Transaction | undefined {
  const cursor = tr.selection instanceof TextSelection ? tr.selection.$cursor : null;

  if (cursor === null) return undefined;
  const spaced = cursor.nodeBefore?.text === " ";
  const end = spaced ? cursor.pos - 1 : cursor.pos;
  const chip = spaced ? tr.doc.resolve(end).nodeBefore : cursor.nodeBefore;

  if (chip === null) return undefined;
  const reference = composerReference(chip);

  if (reference?.kind !== "clipboard" || reference.body !== body) return undefined;
  const from = end - chip.nodeSize;
  tr.replaceWith(from, end, Fragment.fromJSON(tr.doc.type.schema, draftContent(body)));

  return tr
    .setSelection(TextSelection.create(tr.doc, tr.mapping.map(cursor.pos)))
    .setMeta("paste", true);
}

function referenceTokens(
  tr: Transaction,
  ranges: readonly { readonly from: number; readonly to: number }[],
  catalog: Parameters<typeof messageParts>[1],
): Transaction {
  const texts = new Map<number, string>();

  for (const { from, to } of ranges) {
    tr.doc.nodesBetween(
      Math.max(0, from - 1),
      Math.min(tr.doc.content.size, to + 1),
      (node, pos) => {
        if (node.text !== undefined) texts.set(pos, node.text);
      },
    );
  }

  const replacements = [...texts]
    .flatMap(([pos, text]) => {
      const parts = messageParts(text, catalog);

      return parts.some((part) => part.kind === "reference") ? [{ pos, text, parts }] : [];
    })
    .toSorted((left, right) => right.pos - left.pos);

  if (replacements.length === 0) return tr;
  const anchor = draftOffset(tr.doc, tr.selection.anchor);
  const head = draftOffset(tr.doc, tr.selection.head);

  for (const { pos, text, parts } of replacements) {
    tr.replaceWith(
      pos,
      pos + text.length,
      Fragment.fromJSON(
        tr.doc.type.schema,
        parts.map((part) =>
          part.kind === "text"
            ? { type: "text", text: part.text }
            : { type: REFERENCE, attrs: { reference: part.reference } },
        ),
      ),
    );
  }

  return tr.setSelection(
    TextSelection.create(tr.doc, draftPosition(tr.doc, anchor), draftPosition(tr.doc, head)),
  );
}

export function composerReferencesPlugin(files: ReadonlyMap<string, MentionFile>): Plugin {
  return new Plugin({
    appendTransaction(transactions, oldState, newState) {
      if (!transactions.some((transaction) => transaction.docChanged)) return null;

      const complete = transactions.some(
        (transaction) =>
          transaction.getMeta("paste") === true || transaction.getMeta(COMPOSER_RESTORE) === true,
      );

      const ranges = getChangedRanges(combineTransactionSteps(oldState.doc, [...transactions]));

      const tr = referenceTokens(
        newState.tr,
        ranges.map(({ newRange }) => newRange),
        { files, complete },
      );

      return tr.docChanged ? tr : null;
    },
  });
}

export function refreshComposerReferences(
  tr: Transaction,
  files: ReadonlyMap<string, MentionFile>,
): Transaction {
  tr.doc.descendants((node, pos) => {
    const reference = composerReference(node);

    if (reference?.kind !== "file") return;
    const file = files.get(reference.file.url);

    if (file !== undefined && file !== reference.file) {
      tr.setNodeMarkup(pos, undefined, { reference: { ...reference, file } });
    }
  });

  return referenceTokens(tr, [{ from: 0, to: tr.doc.content.size }], {
    files,
    complete: false,
  }).setMeta("addToHistory", false);
}
