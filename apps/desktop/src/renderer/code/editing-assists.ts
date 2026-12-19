import type { Editor } from "@nyte-ai/ui/diffs/edit";
import { WORD_CHARACTER } from "../editor/completion.ts";
import { TagCloser } from "./auto-close-tag.ts";
import type { TagCloserDeps } from "./auto-close-tag.ts";
import type { DocumentHighlightItem, LinkedEditingRanges } from "./lsp-features.ts";
import { selectOffsetRanges } from "./lsp.ts";
import type { LspPosition, LspRange } from "./lsp.ts";
import { RangePainter } from "./range-paint.ts";
import { shiftRange } from "./snippet.ts";
import type { OffsetChange, SnippetSession } from "./snippet.ts";

const HIGHLIGHT_MS = 250;
const LINKED_MS = 80;
const LINKED_EXTENSIONS = /\.(?:[jt]sx|html?|vue|svelte|astro|xml|xhtml)$/iu;
const TAG_NAME_BEFORE = /<\/?[\p{L}\p{N}_$.:-]*$/u;

interface EditingAssistsDeps {
  readonly path: string;
  readonly editor: () => Editor<"file"> | undefined;
  readonly highlights: (
    position: LspPosition,
    signal: AbortSignal,
  ) => Promise<readonly DocumentHighlightItem[]>;
  readonly linkedRanges: (
    position: LspPosition,
    signal: AbortSignal,
  ) => Promise<LinkedEditingRanges | undefined>;
  readonly autoInsert: TagCloserDeps["request"];
}

interface Linked {
  ranges: { start: number; end: number }[];
  readonly wordPattern: RegExp | undefined;
}

/**
 * What the editor does around the caret beyond completion: walks the tab stops of an inserted snippet, marks the
 * other uses of the symbol under the caret, renames a JSX or HTML tag's partner as the tag is edited, and closes a
 * JSX tag once its `>` is typed.
 */
export class EditingAssists {
  private readonly deps: EditingAssistsDeps;

  private readonly painter: RangePainter;

  private readonly tagCloser: TagCloser;

  private snippet: SnippetSession | undefined;

  private linked: Linked | undefined;

  private version: number | undefined;

  private highlightTimer: ReturnType<typeof setTimeout> | undefined;

  private highlightAbort: AbortController | undefined;

  private linkedTimer: ReturnType<typeof setTimeout> | undefined;

  private linkedAbort: AbortController | undefined;

  private mirroring = false;

  private caretPending = false;

  constructor(deps: EditingAssistsDeps) {
    this.deps = deps;
    this.tagCloser = new TagCloser({
      path: deps.path,
      editor: deps.editor,
      caret: () => {
        const selections = deps.editor()?.getViewState().selections;
        const only = selections?.length === 1 ? selections[0] : undefined;

        return only !== undefined &&
          only.start.line === only.end.line &&
          only.start.character === only.end.character
          ? only.end
          : undefined;
      },
      request: deps.autoInsert,
      apply: (insert) => {
        this.mirroring = true;
        try {
          insert();
        } finally {
          this.mirroring = false;
        }
      },
    });
    this.painter = new RangePainter((line) => {
      const document = deps.editor()?.getEditState()?.document;

      return document === undefined || line >= document.lineCount
        ? undefined
        : document.getLineText(line);
    });
  }

  /** True while the assists make an edit of their own, which the rest of the editor should let pass. */
  get applying(): boolean {
    return this.mirroring;
  }

  /** True while the user is walking a snippet's tab stops, so Tab moves between them. */
  get snippetActive(): boolean {
    return this.snippet !== undefined;
  }

  /** Paints the assists' highlights into `host`, the editor's element. */
  attach(host: Element): void {
    this.painter.attach(host);
  }

  /** Cancels pending requests and timers and removes every highlight. */
  dispose(): void {
    clearTimeout(this.highlightTimer);
    clearTimeout(this.linkedTimer);
    this.highlightAbort?.abort();
    this.linkedAbort?.abort();
    this.tagCloser.dispose();
    this.snippet = undefined;
    this.linked = undefined;
    this.painter.dispose();
  }

  /** Starts walking a freshly inserted snippet's tab stops, ending any walk before it. */
  startSnippet(session: SnippetSession | undefined): void {
    this.snippet = session;
    this.paintSnippet();
  }

  /** Stops walking the snippet's tab stops and clears their highlight. */
  endSnippet(): void {
    if (this.snippet === undefined) return;
    this.snippet = undefined;
    this.paintSnippet();
  }

  /** Moves to the next or previous tab stop; false when no snippet is being walked. */
  moveSnippet(direction: 1 | -1): boolean {
    const editor = this.deps.editor();
    const session = this.snippet;

    if (editor === undefined || session === undefined) return false;
    const step = session.move(direction);

    if (step.kind === "finish") {
      this.endSnippet();
      selectOffsetRanges(editor, [{ start: step.caret, end: step.caret }]);
    } else {
      selectOffsetRanges(editor, step.ranges);
    }

    return true;
  }

  /** Follows one edit. `programmatic` edits, such as a completion's, move the tab stops without ending the walk. */
  edited(changes: readonly OffsetChange[], programmatic: boolean): void {
    const document = this.deps.editor()?.getEditState()?.document;
    const undone =
      document !== undefined && this.version !== undefined && document.version < this.version;

    this.version = document?.version;
    if (!programmatic && !this.mirroring) this.tagCloser.edited(changes);
    this.clearHighlights();
    if (
      this.snippet !== undefined &&
      !this.snippet.edited(changes, programmatic || this.mirroring)
    ) {
      this.endSnippet();
    } else {
      this.paintSnippet();
    }
    this.followLinked(changes, programmatic || undone);
    if (this.caretPending) {
      this.caretPending = false;
      this.caretSettled();
    }
  }

  /**
   * Follows the caret: ends a snippet it leaves, and asks again for highlights and linked tags where it rests.
   * Pierre reports the caret an edit moved before the edit, so that caret waits for `edited`.
   */
  caretMoved(): void {
    const version = this.deps.editor()?.getEditState()?.document.version;

    if (this.version !== undefined && version !== this.version) {
      this.caretPending = true;
      queueMicrotask(() => {
        if (!this.caretPending) return;
        this.caretPending = false;
        this.version = this.deps.editor()?.getEditState()?.document.version;
        this.caretSettled();
      });
      return;
    }
    this.version = version;
    this.caretSettled();
  }

  private caretSettled(): void {
    const editor = this.deps.editor();
    const document = editor?.getEditState()?.document;
    const selections = editor?.getViewState().selections;
    const only = selections?.length === 1 ? selections[0] : undefined;
    const caret =
      only !== undefined &&
      only.start.line === only.end.line &&
      only.start.character === only.end.character
        ? only.end
        : undefined;

    if (this.snippet !== undefined && document !== undefined) {
      const head = selections?.at(-1);
      const offset = head === undefined ? undefined : document.offsetAt(head.end);
      const extent = this.snippet.extent();

      if (offset === undefined || offset < extent.start || offset > extent.end) this.endSnippet();
    }
    this.scheduleHighlights(caret);
    this.scheduleLinked(caret);
  }

  private paintSnippet(): void {
    const document = this.deps.editor()?.getEditState()?.document;

    this.painter.set(
      "snippet-placeholder",
      document === undefined || this.snippet === undefined
        ? []
        : this.snippet.placeholders().map((range) => ({
            start: document.positionAt(range.start),
            end: document.positionAt(range.end),
          })),
    );
  }

  private clearHighlights(): void {
    clearTimeout(this.highlightTimer);
    this.highlightAbort?.abort();
    this.painter.set("symbol-read", []);
    this.painter.set("symbol-write", []);
  }

  private scheduleHighlights(caret: LspPosition | undefined): void {
    clearTimeout(this.highlightTimer);
    const document = this.deps.editor()?.getEditState()?.document;
    const line =
      caret === undefined || document === undefined ? "" : document.getLineText(caret.line);
    const onWord =
      caret !== undefined &&
      (WORD_CHARACTER.test(line.charAt(caret.character)) ||
        WORD_CHARACTER.test(line.charAt(caret.character - 1)));

    if (caret === undefined || !onWord) return this.clearHighlights();
    this.highlightTimer = setTimeout(() => {
      this.highlightAbort?.abort();
      const controller = new AbortController();
      const version = this.deps.editor()?.getEditState()?.document.version;

      this.highlightAbort = controller;
      void this.deps
        .highlights(caret, controller.signal)
        .catch((): readonly DocumentHighlightItem[] => [])
        .then((items) => {
          if (
            controller.signal.aborted ||
            this.deps.editor()?.getEditState()?.document.version !== version
          ) {
            return;
          }
          const ranges = (kind: DocumentHighlightItem["kind"][]): LspRange[] =>
            items.filter((item) => kind.includes(item.kind)).map((item) => item.range);

          this.painter.set("symbol-read", ranges(["read", "text"]));
          this.painter.set("symbol-write", ranges(["write"]));
        });
    }, HIGHLIGHT_MS);
  }

  private scheduleLinked(caret: LspPosition | undefined): void {
    clearTimeout(this.linkedTimer);
    const document = this.deps.editor()?.getEditState()?.document;

    if (caret === undefined || document === undefined || !LINKED_EXTENSIONS.test(this.deps.path)) {
      this.linked = undefined;
      return;
    }
    const offset = document.offsetAt(caret);

    if (
      this.linked?.ranges.some((range) => range.start <= offset && offset <= range.end) === true
    ) {
      return;
    }
    this.linked = undefined;
    if (!TAG_NAME_BEFORE.test(document.getLineText(caret.line).slice(0, caret.character))) return;
    this.linkedTimer = setTimeout(() => {
      this.linkedAbort?.abort();
      const controller = new AbortController();
      const version = document.version;

      this.linkedAbort = controller;
      void this.deps
        .linkedRanges(caret, controller.signal)
        .catch(() => undefined)
        .then((found) => {
          const current = this.deps.editor()?.getEditState()?.document;

          if (found === undefined || controller.signal.aborted || current?.version !== version) {
            return;
          }
          const ranges = found.ranges.map((range) => ({
            start: current.offsetAt(range.start),
            end: current.offsetAt(range.end),
          }));

          if (ranges.some((range) => range.start <= offset && offset <= range.end)) {
            this.linked = { ranges, wordPattern: found.wordPattern };
          }
        });
    }, LINKED_MS);
  }

  private followLinked(changes: readonly OffsetChange[], passive: boolean): void {
    const linked = this.linked;
    const editor = this.deps.editor();
    const document = editor?.getEditState()?.document;

    if (linked === undefined || editor === undefined || document === undefined) return;
    if (passive && !this.mirroring) {
      this.linked = undefined;
      return;
    }
    const change = changes.length === 1 ? changes[0] : undefined;
    const target =
      change === undefined || this.mirroring
        ? undefined
        : linked.ranges.findIndex(
            (range) => range.start <= change.start && change.end <= range.end,
          );
    const caret = editor.getViewState().selections?.at(-1);
    const typedHere =
      change !== undefined &&
      caret !== undefined &&
      document.offsetAt(caret.end) === change.start + change.text.length;

    if (!this.mirroring && (target === undefined || target < 0 || !typedHere)) {
      if (
        changes.some((each) =>
          linked.ranges.some((range) => each.start <= range.end && range.start <= each.end),
        )
      ) {
        this.linked = undefined;
      } else {
        this.shiftLinked(linked, changes);
      }
      return;
    }
    if (!this.shiftLinked(linked, changes) || target === undefined || target < 0) return;
    const edited = linked.ranges[target];

    if (edited === undefined) return;
    const text = document.getTextSlice(edited.start, edited.end);

    if (linked.wordPattern !== undefined && !linked.wordPattern.test(text)) {
      this.linked = undefined;
      return;
    }
    const version = document.version;

    queueMicrotask(() => {
      const current = this.deps.editor();
      const now = current?.getEditState()?.document;

      if (
        current === undefined ||
        now === undefined ||
        now.version !== version ||
        this.linked !== linked
      ) {
        return;
      }
      const edits = linked.ranges
        .filter(
          (range, index) => index !== target && now.getTextSlice(range.start, range.end) !== text,
        )
        .map((range) => ({
          range: { start: now.positionAt(range.start), end: now.positionAt(range.end) },
          newText: text,
        }));

      if (edits.length === 0) return;
      this.mirroring = true;
      try {
        current.applyEdits(edits);
      } finally {
        this.mirroring = false;
      }
    });
  }

  private shiftLinked(linked: Linked, changes: readonly OffsetChange[]): boolean {
    for (const change of changes.toSorted((a, b) => b.start - a.start)) {
      const ranges: { start: number; end: number }[] = [];

      for (const range of linked.ranges) {
        const moved = shiftRange(range, change, true);

        if (moved === undefined) {
          this.linked = undefined;
          return false;
        }
        ranges.push({ ...moved });
      }
      linked.ranges = ranges;
    }

    return true;
  }
}
