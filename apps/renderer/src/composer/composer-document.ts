import { combineTransactionSteps, Extension, getChangedRanges, Node } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { history, redo, undo } from "@tiptap/pm/history";
import { Fragment } from "@tiptap/pm/model";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, Plugin, TextSelection } from "@tiptap/pm/state";
import type { Command, Transaction } from "@tiptap/pm/state";
import type { ExcerptSource, MentionFile, MessageReference } from "../references/message-references.ts";
import { messageParts, referenceText } from "../references/message-references.ts";

export const COMPOSER_RESTORE = "composerRestore";

const REFERENCE = "composerReference";

const HARD_BREAK = "hardBreak";

export interface CommandArgument {
  readonly command: string;
  readonly start: number;
  readonly query: string;
}

const COMMAND_ARGUMENT = /^[ \t]*\/([a-z0-9][a-z0-9-]*)[ \t]+/u;

/**
 * Finds the text a draft gives the command it starts with, or undefined when
 * it starts with none, spans lines, or the caret is before that text.
 */
export function findCommandArgument(value: string, cursor: number): CommandArgument | undefined {
  const found = COMMAND_ARGUMENT.exec(value);
  const command = found?.[1];

  if (found === null || command === undefined || /[\r\n]/u.test(value)) return undefined;
  const start = found[0].length;

  return cursor < start ? undefined : { command, start, query: value.slice(start, cursor) };
}

export interface CompletionTrigger {
  readonly kind: "@" | "/";
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

function tokenEnd(value: string, caret: number, parenthesized: boolean): number {
  const stop = value.slice(caret).search(parenthesized ? /[\s)]/u : /\s/u);

  return stop === -1 ? value.length : caret + stop;
}

export function completionTrigger(
  value: string,
  cursor = value.length,
): CompletionTrigger | undefined {
  const caret = Math.max(0, Math.min(cursor, value.length));
  let start = caret;

  while (start > 0 && (value[start - 1] ?? "").trim() !== "") start -= 1;
  const kind = value[start];

  if (start === caret) return undefined;

  if (kind === "@" || kind === "/") {
    return {
      kind,
      start,
      end: tokenEnd(value, caret, false),
      query: value.slice(start + 1, caret),
    };
  }
  const opener = value.lastIndexOf("(@", caret - 2);
  const query = value.slice(opener + 2, caret);

  if (opener < start || opener + 2 > caret || query.includes(")")) return undefined;

  return { kind: "@", start: opener + 1, end: tokenEnd(value, caret, true), query };
}

export type ComposerContentPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "reference"; readonly path: string }
  | { readonly kind: "skill"; readonly name: string; readonly location: string }
  | { readonly kind: "excerpt"; readonly source: ExcerptSource; readonly text: string };

export function referencePart(reference: MessageReference): ComposerContentPart | null {
  switch (reference.kind) {
    case "file":
      return { kind: "reference", path: reference.file.path };
    case "skill":
      return { kind: "skill", name: reference.name, location: reference.path };
    case "clipboard":
      return { kind: "text", text: reference.body };
    case "excerpt":
      return { kind: "excerpt", source: reference.source, text: reference.text };
    case "mention":
      return null;
    default: {
      const exhaustive: never = reference;

      return exhaustive;
    }
  }
}

export function contentDraftText(content: string | readonly ComposerContentPart[]): string {
  if (typeof content === "string") return content;

  return content
    .map((part) => {
      switch (part.kind) {
        case "text":
          return part.text;
        case "reference": {
          const url = new URL("file:///");
          url.pathname = part.path;

          return `@${url.href}`;
        }
        case "skill":
          return referenceText({ kind: "skill", name: part.name, path: part.location });
        case "excerpt":
          return referenceText({ kind: "excerpt", source: part.source, text: part.text });
        default: {
          const exhaustive: never = part;

          return exhaustive;
        }
      }
    })
    .join("");
}

function validMessageReference(value: unknown): value is MessageReference {
  if (typeof value !== "object" || value === null || !("kind" in value)) return false;

  switch (value.kind) {
    case "file":
      return "file" in value && typeof value.file === "object" && value.file !== null;
    case "skill":
      return (
        "name" in value &&
        typeof value.name === "string" &&
        "path" in value &&
        typeof value.path === "string"
      );
    case "mention":
      return "id" in value && value.id === "current-conversation";
    case "clipboard":
      return "body" in value && typeof value.body === "string";
    case "excerpt":
      return (
        "source" in value &&
        typeof value.source === "object" &&
        value.source !== null &&
        "text" in value &&
        typeof value.text === "string"
      );
    default:
      return false;
  }
}

export function composerReference(node: ProseMirrorNode): MessageReference | undefined {
  const reference: unknown = node.attrs["reference"];

  return node.type.name === REFERENCE && validMessageReference(reference) ? reference : undefined;
}

function leafText(node: ProseMirrorNode): string {
  if (node.text !== undefined) return node.text;

  if (node.type.name === HARD_BREAK) return "\n";
  const reference = composerReference(node);

  return reference === undefined ? "" : referenceText(reference);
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
  renderHTML: ({ node }) => ["span", leafText(node)],
  renderText: ({ node }) => leafText(node),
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
        const hardBreak = tr.doc.type.schema.nodes[HARD_BREAK];

        if (hardBreak === undefined) return false;
        tr.replaceSelectionWith(hardBreak.create()).scrollIntoView();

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

export interface ComposerDocumentState {
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

export function sameComposerDocument(
  left: ComposerDocumentState,
  right: ComposerDocumentState,
): boolean {
  return (
    left.text === right.text &&
    left.selectionStart === right.selectionStart &&
    left.selectionEnd === right.selectionEnd
  );
}

export interface ComposerSubmission {
  readonly text: string;
  readonly references: readonly MessageReference[];
  readonly parts: readonly ComposerContentPart[];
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
  const parts: ComposerContentPart[] = [];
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
    parts: parts.flatMap((part): readonly ComposerContentPart[] => {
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
