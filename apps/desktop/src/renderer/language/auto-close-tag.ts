import type { Editor } from "@nyte-ai/ui/diffs/edit";
import { indentUnit, TAB_COLUMNS } from "../editing/indentation.ts";
import { languageCall, objectRecord, parseRange, selectOffsetRanges, toFileUri } from "./lsp.ts";
import type { LspPosition, LspPositionRequest, LspRange } from "./lsp.ts";
import { parseSnippet } from "./snippet.ts";
import type { OffsetChange } from "./snippet.ts";

const JSX_FILE = /\.[jt]sx$/iu;

interface AutoInsertOptions {
  readonly typed: string;
  readonly tabSize: number;
  readonly insertSpaces: boolean;
}

export interface AutoInsertEdit {
  readonly range: LspRange;
  readonly newText: string;
  readonly snippet: boolean;
}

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

export function parseAutoInsert(raw: unknown): AutoInsertEdit | undefined {
  if (!objectRecord(raw)) return undefined;
  const edit = raw["_vs_textEdit"];
  if (!objectRecord(edit) || typeof edit["newText"] !== "string") return undefined;
  const range = parseRange(edit["range"]);

  return range === undefined
    ? undefined
    : { range, newText: edit["newText"], snippet: raw["_vs_textEditFormat"] === 2 };
}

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

export interface TagCloserDeps {
  readonly path: string;
  readonly editor: () => Editor<"file"> | undefined;
  readonly caret: () => LspPosition | undefined;
  readonly request: (
    position: LspPosition,
    options: AutoInsertOptions,
    signal: AbortSignal,
  ) => Promise<AutoInsertEdit | undefined>;
  readonly apply: (insert: () => void) => void;
}

export class TagCloser {
  private readonly deps: TagCloserDeps;

  private abort: AbortController | undefined;

  constructor(deps: TagCloserDeps) {
    this.deps = deps;
  }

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

  dispose(): void {
    this.abort?.abort();
    this.abort = undefined;
  }
}
