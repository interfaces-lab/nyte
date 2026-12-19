import type { Editor } from "@nyte-ai/ui/diffs/edit";
import { indentUnit, TAB_COLUMNS } from "../editor/indentation.ts";
import { languageCall, objectRecord, parseRange, selectOffsetRanges, toFileUri } from "./lsp.ts";
import type { LspPosition, LspPositionRequest, LspRange } from "./lsp.ts";
import { parseSnippet } from "./snippet.ts";
import type { OffsetChange } from "./snippet.ts";

const JSX_FILE = /\.[jt]sx$/iu;

/** What an auto-insert request tells the server about the keystroke and the file's indentation. */
export interface AutoInsertOptions {
  /** The character the user typed, such as `>`. */
  readonly typed: string;
  /** How many columns one indent level takes. */
  readonly tabSize: number;
  /** Whether the file indents with spaces rather than tabs. */
  readonly insertSpaces: boolean;
}

/** The closing tag tsc answers `textDocument/_vs_onAutoInsert` with, such as `$0</div>` after `<div>`. */
export interface AutoInsertEdit {
  /** Where the text goes, usually an empty range at the caret. */
  readonly range: LspRange;
  /** The text to insert, in snippet syntax when `snippet` is true. */
  readonly newText: string;
  /** Whether `newText` is a snippet with tab stops such as `$0`, rather than plain text. */
  readonly snippet: boolean;
}

/**
 * Where the caret stands after the `>` the change typed in a `.tsx` or `.jsx` file, which tsc may close the tag
 * after, in the document the change made; undefined for any other change.
 */
export function closingTagPosition(
  path: string,
  changes: readonly OffsetChange[],
  document: { positionAt(offset: number): LspPosition },
): LspPosition | undefined {
  const change = changes.length === 1 ? changes[0] : undefined;

  return change?.text === ">" && JSX_FILE.test(path)
    ? document.positionAt(change.start + 1)
    : undefined;
}

/** Reads a `textDocument/_vs_onAutoInsert` answer, or undefined when it holds no usable edit. */
export function parseAutoInsert(raw: unknown): AutoInsertEdit | undefined {
  if (!objectRecord(raw)) return undefined;
  const edit = raw["_vs_textEdit"];
  if (!objectRecord(edit) || typeof edit["newText"] !== "string") return undefined;
  const range = parseRange(edit["range"]);

  return range === undefined
    ? undefined
    : { range, newText: edit["newText"], snippet: raw["_vs_textEditFormat"] === 2 };
}

/**
 * Asks the file's server what to insert after the character just typed, with the experimental request tsc --lsp
 * serves, `textDocument/_vs_onAutoInsert`. Resolves to undefined when there is nothing to insert. A server without
 * the request answers with an error, and the promise rejects.
 */
export async function requestAutoInsert(
  input: LspPositionRequest & AutoInsertOptions,
): Promise<AutoInsertEdit | undefined> {
  return parseAutoInsert(
    await languageCall(input, "textDocument/_vs_onAutoInsert", {
      _vs_textDocument: { uri: toFileUri(input.folder, input.path) },
      _vs_position: { line: input.line, character: input.character },
      _vs_ch: input.typed,
      _vs_options: { tabSize: input.tabSize, insertSpaces: input.insertSpaces },
    }),
  );
}

/** Inserts the closing tag and puts the caret at its `$0`, between the tags, or else after it. */
export function applyAutoInsert(editor: Editor<"file">, edit: AutoInsertEdit): void {
  const document = editor.getEditState()?.document;
  if (document === undefined) return;
  const parsed = edit.snippet ? parseSnippet(edit.newText) : { text: edit.newText, stops: [] };
  const caret = parsed.stops.find((stop) => stop.index === 0)?.start ?? parsed.text.length;
  const start = document.offsetAt(edit.range.start);

  editor.applyEdits([{ range: edit.range, newText: document.normalizeEol(parsed.text) }]);
  const at = start + document.normalizeEol(parsed.text.slice(0, caret)).length;

  selectOffsetRanges(editor, [{ start: at, end: at }]);
}

/** What a {@linkcode TagCloser} reads from the editor it serves and how it reaches the language server. */
export interface TagCloserDeps {
  /** The file's path in its folder, which decides whether it is a `.tsx` or `.jsx` file. */
  readonly path: string;
  /** The editor showing the file, or undefined before it mounts. */
  readonly editor: () => Editor<"file"> | undefined;
  /** Where the caret is now, or undefined when the editor has no single caret. */
  readonly caret: () => LspPosition | undefined;
  /** Asks the server for the closing tag at `position`. The closer aborts `signal` when the user edits again. */
  readonly request: (
    position: LspPosition,
    options: AutoInsertOptions,
    signal: AbortSignal,
  ) => Promise<AutoInsertEdit | undefined>;
  /** Runs the insert as the editor's own edit, which completion and the other assists leave alone. */
  readonly apply: (insert: () => void) => void;
}

/**
 * Closes a JSX tag as VS Code does: after the user types the `>` of an opening tag in a `.tsx` or `.jsx` file, it
 * asks tsc for the closing tag and inserts it with the caret between the two, unless the user typed on or moved
 * the caret first.
 */
export class TagCloser {
  private readonly deps: TagCloserDeps;

  private abort: AbortController | undefined;

  constructor(deps: TagCloserDeps) {
    this.deps = deps;
  }

  /** Follows an edit the user made: a `>` asks for the closing tag, and any edit drops an answer still on its way. */
  edited(changes: readonly OffsetChange[]): void {
    this.dispose();
    const editor = this.deps.editor();
    const document = editor?.getEditState()?.document;
    const at =
      document === undefined ? undefined : closingTagPosition(this.deps.path, changes, document);
    if (editor === undefined || document === undefined || at === undefined) return;
    const { version } = document;
    const unit = indentUnit(this.deps.path, document.getText()) ?? "  ";
    const controller = new AbortController();

    this.abort = controller;
    void this.deps
      .request(
        at,
        {
          typed: ">",
          tabSize: unit === "\t" ? TAB_COLUMNS : unit.length,
          insertSpaces: unit !== "\t",
        },
        controller.signal,
      )
      .then((edit) => {
        const caret = this.deps.caret();

        if (
          edit !== undefined &&
          !controller.signal.aborted &&
          this.deps.editor() === editor &&
          editor.getEditState()?.document.version === version &&
          caret?.line === at.line &&
          caret.character === at.character
        ) {
          this.deps.apply(() => applyAutoInsert(editor, edit));
        }
      })
      .catch(() => undefined);
  }

  /** Drops any answer still on its way. */
  dispose(): void {
    this.abort?.abort();
    this.abort = undefined;
  }
}
