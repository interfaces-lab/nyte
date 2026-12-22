import type { Connection } from "@nyte-ai/sdk/connect";
import type { ReviewFile } from "@nyte-ai/sdk/server";
import type { FileContents, LineAnnotation } from "@nyte-ai/ui/diffs";
import type { EditorSelection, TextEdit } from "@nyte-ai/ui/diffs/edit";
import type { CodeViewItem } from "@nyte-ai/ui/diffs/react";
import { toast } from "@nyte-ai/ui/toast";
import { errorMessage } from "../../shared/error-message.ts";
import { addToChat, NO_CHAT } from "../composer/add-to-chat.ts";
import { replaceContents } from "../editing/outside-edits.ts";
import { adoptSheet } from "../editing/pierre-editor.ts";
import type { ReviewFeed, ReviewJump } from "./review-feed.ts";
import {
  hunkAtLine,
  keptBase,
  pendingHunks,
  sameHunk,
  splitLines,
  undoEdit,
} from "./review-hunks.ts";
import type { ReviewHunk } from "./review-hunks.ts";

/** Lines a comment is about: 1-based and inclusive, in the file as it is now or, `old`, in base. */
export interface CommentLines {
  /** `new` for lines of the file as it is now, `old` for lines of base. */
  readonly side: "new" | "old";
  /** The first line. */
  readonly start: number;
  /** The last line. */
  readonly end: number;
}

/** A line comment being written, shown after the annotation line `anchor`. */
export interface CommentDraft {
  /** The lines the comment is about. */
  readonly lines: CommentLines;
  /** The 1-based line of the file the comment box shows after, or 0 for the top of the file. */
  readonly anchor: number;
  /** Before the removed lines shown at `anchor`, or after them when the comment is about them. */
  readonly place: "before" | "after";
  /** The text of the lines, which goes to the chat with the comment. */
  readonly code: string;
}

interface ReviewSlot {
  readonly comment: "before" | "after" | null;
  readonly hunk: number | null;
}

interface ReviewState {
  readonly entry: ReviewFile | undefined;
  readonly hunks: readonly ReviewHunk[];
  readonly active: number;
  readonly caret: number | undefined;
  readonly comment: CommentDraft | null;
  readonly slots: ReadonlyMap<number, ReviewSlot>;
  readonly busy: boolean;
}

/** What the window asks of the review in a document: the active editor's commands. */
export interface DocumentReview {
  /** The hunks waiting in the file, or undefined while nothing in it waits for review. */
  readonly hunks: () => readonly ReviewHunk[] | undefined;
  /** The 0-based line the caret is on, or undefined before the editor reports one. */
  readonly caretLine: () => number | undefined;
  /** Keeps the hunk under the caret. */
  readonly keep: () => void;
  /** Undoes the hunk under the caret and saves the file. */
  readonly undo: () => void;
  /** Opens a comment on the selected lines. */
  readonly comment: () => void;
  /** Puts the caret on the first line of hunk `index` and scrolls to it. */
  readonly jumpTo: (index: number) => void;
}

/** What a {@linkcode ReviewSession} needs from the document it reviews. */
export interface ReviewSessionInput {
  /** The connection that removes a file Undo takes back to nothing. */
  readonly connection: Pick<Connection, "call">;
  /** The window's folder. */
  readonly folder: string;
  /** The file's path in the folder. */
  readonly path: string;
  /** The folder's review feed, or null where nothing reviews. */
  readonly feed: ReviewFeed | null;
  /** The editor showing the file, or undefined before it attaches. */
  readonly editor: () =>
    | {
        getText(): string;
        getFile(): FileContents | undefined;
        applyEdits(edits: TextEdit[]): void;
        getViewState(): { readonly selections?: EditorSelection[] };
      }
    | undefined;
  /** The code view the editor draws in, where the review draws its annotations. */
  readonly viewer: () => {
    getItem(id: string): CodeViewItem<undefined> | undefined;
    updateItem(item: CodeViewItem<undefined>): boolean;
  } | null;
  /** Called with how many hunks wait in the file, or undefined when the file has no review entry or the session stops. */
  readonly onCount?: (count: number | undefined) => void;
  /** The file an agent made was removed by Undo. */
  readonly onRemoved?: () => void;
}

const IDLE: ReviewState = {
  entry: undefined,
  hunks: [],
  active: -1,
  caret: undefined,
  comment: null,
  slots: new Map(),
  busy: false,
};

const ADDED = "var(--diffs-addition-base)";
const REMOVED = "var(--diffs-deletion-base)";

function tint(base: string, light: number, dark: number): string {
  return `light-dark(color-mix(in lab, var(--diffs-computed-decoration-bg) ${String(light)}%, ${base}), color-mix(in lab, var(--diffs-computed-decoration-bg) ${String(dark)}%, ${base}))`;
}

function reviewSheetText(
  added: readonly number[],
  every: boolean,
  removed: readonly number[],
): string {
  const rules = [
    `:host {\n  --nyte-review-removed-bg: light-dark(color-mix(in lab, var(--diffs-bg) 88%, ${REMOVED}), color-mix(in lab, var(--diffs-bg) 80%, ${REMOVED}));\n  --nyte-review-removed-bar: ${REMOVED};\n}`,
  ];
  const lines = every
    ? "[data-line]"
    : added.map((line) => `[data-line="${String(line)}"]`).join(", ");
  const gutters = every
    ? "[data-column-number]"
    : added.map((line) => `[data-column-number="${String(line)}"]`).join(", ");

  if (lines !== "") {
    rules.push(
      `:is(${lines}) { --diffs-diff-line-mix-target: ${ADDED}; --diffs-hover-mix-target: ${ADDED}; --diffs-computed-diff-line-bg: ${tint(ADDED, 88, 80)}; }`,
      `:is(${gutters}) { --diffs-diff-line-mix-target: ${ADDED}; --diffs-hover-mix-target: ${ADDED}; --diffs-computed-diff-line-bg: ${tint(ADDED, 91, 85)}; box-shadow: inset 3px 0 0 ${ADDED}; }`,
      `:is(${lines})[data-editor-active-line]:not([data-selected-line]), :is(${gutters})[data-editor-active-line]:not([data-selected-line]) { --diffs-computed-editor-active-line-bg: var(--diffs-computed-selected-line-bg); }`,
    );
  }
  const deleted = removed
    .map((line) =>
      line === 0
        ? '[data-gutter] > [data-gutter-buffer="annotation"]:first-child'
        : `[data-column-number="${String(line)}"] + [data-gutter-buffer="annotation"]`,
    )
    .join(", ");

  if (deleted !== "") {
    rules.push(
      `:is(${deleted}) { background-color: ${tint(REMOVED, 91, 85)}; box-shadow: inset 3px 0 0 ${REMOVED}; }`,
    );
  }

  return rules.join("\n");
}

/** The review of one open document: its pending hunks, shadow sheet, annotations, and actions. */
export class ReviewSession {
  private state: ReviewState = IDLE;
  private readonly listeners = new Set<() => void>();
  private readonly sheet: CSSStyleSheet | undefined =
    typeof CSSStyleSheet === "function" ? new CSSStyleSheet() : undefined;
  private sheetText = "";
  private annotationVersion = 0;
  private hover = -1;
  private saved: string | undefined;
  private scheduled = false;
  private countShown: number | undefined | null = null;
  /** What the owner has written in the open comment box, kept while its row is drawn again. */
  commentWords = "";

  private readonly input: ReviewSessionInput;
  private loaded = "";
  private document: { save: () => Promise<void>; scrollToLine: (line: number) => void } | undefined;

  constructor(input: ReviewSessionInput) {
    this.input = input;
  }

  /** Connects the document's save and scroll, once it is open. */
  bind(document: { save: () => Promise<void>; scrollToLine: (line: number) => void }): void {
    this.document = document;
  }

  /** The text the document opened with, read until the editor attaches. */
  opened(text: string): void {
    this.loaded = text;
  }

  /** Keeps what the owner typed in the comment box. */
  setCommentWords(words: string): void {
    this.commentWords = words;
  }

  /** Calls `listener` whenever the review's state changes. Returns the function that stops it. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The review's state now, for `useSyncExternalStore`. */
  readonly get = (): ReviewState => this.state;

  /** Follows the feed's entry for the file, and jumps asked of it, until the returned function runs. */
  start(): () => void {
    const feed = this.input.feed;

    if (feed === null) return () => this.input.onCount?.(undefined);
    const follow = (): void => {
      const entry = feed.get().byPath.get(this.input.path);

      if (entry !== this.state.entry) this.recompute(entry);
    };
    const stopFeed = feed.subscribe(follow);
    const stopJumps = feed.subscribeJumps(() => this.takeJump());

    follow();

    return () => {
      stopFeed();
      stopJumps();
      this.input.onCount?.(undefined);
    };
  }

  /** The editor's text changed; recompute once the change has been reported. */
  edited(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.recompute(this.state.entry);
    });
  }

  /** The editor holds what is on disk: `text`. */
  clean(text: string): void {
    this.saved = text;
    this.edited();
  }

  /** Adopts the review sheet into the editor's shadow root. */
  attach(host: HTMLElement): void {
    if (this.sheet !== undefined) adoptSheet(host, this.sheet);
  }

  /** The editor attached: compute from its text, and draw into the view it shows. */
  attached(): void {
    this.recompute(this.state.entry);
    this.draw();
  }

  /** Follows the caret, which decides the hunk Keep and Undo act on. */
  caretMoved(selections: readonly EditorSelection[] | undefined): void {
    const primary = selections?.at(-1);
    const head =
      primary === undefined ? undefined : primary.direction === -1 ? primary.start : primary.end;

    this.set({ caret: head?.line });
  }

  /** Makes hunk `hunk`, under the pointer, the one whose actions show. -1 hands back to the caret's hunk. */
  pointerAt(hunk: number): void {
    if (hunk === this.hover) return;
    this.hover = hunk;
    this.set({});
  }

  /** Keeps hunk `index`, so it no longer waits for review. */
  keep(index: number): void {
    void this.act(index, (hunk, entry) => this.keepPath(keptBase(entry.base, hunk)));
  }

  /**
   * Puts base's lines back in place of hunk `index` and saves the file. Undoing the whole of a file an agent made
   * removes the file.
   */
  undo(index: number): void {
    void this.act(index, async (hunk, entry, text) => {
      const editor = this.input.editor();

      if (editor === undefined) return;
      if (entry.created && entry.base === undefined && hunk.added.join("") === text) {
        await this.remove();

        return;
      }
      const edit = undoEdit(text, hunk);

      editor.applyEdits([{ range: edit.range, newText: edit.text }]);
      await this.document?.save();
    });
  }

  /** Keeps every hunk waiting in the file. */
  keepFile(): void {
    void this.run(() => this.keepPath());
  }

  /** Puts the whole file back as base has it and saves it, or removes it when an agent made it. */
  undoFile(): void {
    const entry = this.state.entry;
    const editor = this.input.editor();

    if (entry === undefined || entry.too_large === true || editor === undefined) return;
    void this.run(async () => {
      if (entry.base === undefined) {
        await this.remove();

        return;
      }
      replaceContents(editor, entry.base);
      await this.document?.save();
    });
  }

  /** Opens a comment on hunk `index`, or on the selection's lines when `index` is absent. */
  openComment(index?: number): void {
    this.commentWords = "";
    const lines = splitLines(this.currentText());
    const hunk = index === undefined ? undefined : this.state.hunks[index];

    if (hunk !== undefined && hunk.added.length === 0) {
      this.set({
        comment: {
          lines: {
            side: "old",
            start: hunk.baseStart + 1,
            end: hunk.baseStart + hunk.removed.length,
          },
          anchor: hunk.start,
          place: "after",
          code: hunk.removed.join(""),
        },
      });

      return;
    }

    let range: CommentLines;

    if (hunk !== undefined) {
      range = { side: "new", start: hunk.start + 1, end: hunk.start + hunk.added.length };
    } else {
      const caret = this.state.caret ?? 0;
      const selection = this.input.editor()?.getViewState().selections?.at(-1);

      if (selection === undefined) {
        range = { side: "new", start: caret + 1, end: caret + 1 };
      } else {
        const first = Math.min(selection.start.line, selection.end.line);
        const lastPosition =
          selection.start.line > selection.end.line ? selection.start : selection.end;
        const last =
          lastPosition.line > first && lastPosition.character === 0
            ? lastPosition.line - 1
            : lastPosition.line;

        range = { side: "new", start: first + 1, end: last + 1 };
      }
    }
    const end = Math.min(Math.max(range.end, range.start), Math.max(lines.length, 1));

    this.set({
      comment: {
        lines: { ...range, end },
        anchor: end,
        place: "before",
        code: lines.slice(range.start - 1, end).join(""),
      },
    });
  }

  /** Closes the comment box and drops what was typed in it. */
  closeComment(): void {
    this.commentWords = "";
    this.set({ comment: null });
  }

  /** Adds the open comment to the docked chat's composer. Returns false when no chat is open to take it. */
  sendComment(words: string): boolean {
    const draft = this.state.comment;

    if (draft === null || words.trim() === "") return false;
    const added = addToChat({
      reference: {
        kind: "excerpt",
        source: {
          kind: "diff",
          path: `${this.input.folder.replace(/\/+$/u, "")}/${this.input.path}`,
          side: draft.lines.side,
          start: draft.lines.start,
          end: draft.lines.end,
          comment: words.trim(),
        },
        text: draft.code.replace(/\r?\n$/u, ""),
      },
    });

    if (!added) {
      toast.add({ type: "error", title: "Couldn’t add the comment", description: NO_CHAT });

      return false;
    }
    this.closeComment();

    return true;
  }

  /** Puts the caret on the first line of hunk `index` and scrolls to it. */
  jumpTo(index: number): void {
    const hunk = this.state.hunks[index];

    if (hunk === undefined) return;
    this.hover = -1;
    this.document?.scrollToLine(hunk.start + 1);
    this.set({ caret: hunk.start });
  }

  /** The commands the window runs on this document. */
  readonly handle: DocumentReview = {
    hunks: () => (this.state.entry === undefined ? undefined : this.state.hunks),
    caretLine: () => this.state.caret,
    keep: () => {
      const index = hunkAtLine(this.state.hunks, this.state.caret ?? -1);

      if (index >= 0) this.keep(index);
    },
    undo: () => {
      const index = hunkAtLine(this.state.hunks, this.state.caret ?? -1);

      if (index >= 0) this.undo(index);
    },
    comment: () => this.openComment(),
    jumpTo: (index) => this.jumpTo(index),
  };

  private takeJump(): void {
    if (this.state.entry === undefined || this.input.editor() === undefined) return;
    const at: ReviewJump | undefined = this.input.feed?.takeJump(this.input.path);

    if (at !== undefined) this.jumpTo(at === "first" ? 0 : this.state.hunks.length - 1);
  }

  private async keepPath(base?: string): Promise<void> {
    if (this.input.feed === null) return;
    if ((await this.input.feed.keep(this.input.path, base)) === "conflict") {
      toast.add({
        type: "error",
        title: "The file changed while you reviewed it",
        description: "Look over its edits again, then keep them.",
      });
    }
  }

  private async remove(): Promise<void> {
    await this.input.connection.call("files.remove", {
      folder: this.input.folder,
      paths: [this.input.path],
    });
    this.input.onRemoved?.();
  }

  private async run(work: () => Promise<void>): Promise<void> {
    if (this.state.busy) return;
    this.set({ busy: true });
    try {
      await work();
    } catch (cause: unknown) {
      toast.add({
        type: "error",
        title: "Couldn’t finish the review",
        description: errorMessage(cause),
      });
    } finally {
      this.set({ busy: false });
    }
  }

  private async act(
    index: number,
    work: (hunk: ReviewHunk, entry: ReviewFile, text: string) => Promise<void>,
  ): Promise<void> {
    const shown = this.state.hunks[index];

    await this.run(async () => {
      const entry = this.state.entry;
      const text = this.currentText();
      const fresh =
        entry === undefined
          ? []
          : pendingHunks({ base: entry.base, current: text, saved: this.saved });
      const hunk = shown === undefined ? undefined : fresh.find((found) => sameHunk(found, shown));

      if (entry === undefined || hunk === undefined) {
        toast.add({
          type: "error",
          title: "The file changed under this edit",
          description: "Try again on the edit as it is now.",
        });

        return;
      }
      await work(hunk, entry, text);
    });
  }

  private currentText(): string {
    const editor = this.input.editor();

    return editor?.getFile() === undefined ? this.loaded : editor.getText();
  }

  private recompute(entry: ReviewFile | undefined): void {
    const hunks =
      entry === undefined || entry.too_large === true
        ? []
        : pendingHunks({ base: entry.base, current: this.currentText(), saved: this.saved });
    const same =
      entry === this.state.entry &&
      hunks.length === this.state.hunks.length &&
      hunks.every((hunk, index) => {
        const held = this.state.hunks[index];

        return held !== undefined && held.start === hunk.start && sameHunk(held, hunk);
      });

    if (!same) this.set({ entry, hunks });
    this.takeJump();
  }

  private set(change: Partial<ReviewState>): void {
    const next = { ...this.state, ...change };
    const caretHunk = hunkAtLine(next.hunks, next.caret ?? -1);
    const active = next.entry === undefined ? -1 : this.hover >= 0 ? this.hover : caretHunk;
    let slots = next.slots;

    if (change.hunks !== undefined || change.comment !== undefined || change.entry !== undefined) {
      const built = new Map<number, ReviewSlot>();

      if (next.entry !== undefined) {
        next.hunks.forEach((hunk, index) => built.set(hunk.start, { comment: null, hunk: index }));
      }
      if (next.comment !== null) {
        built.set(next.comment.anchor, {
          comment: next.comment.place,
          hunk: built.get(next.comment.anchor)?.hunk ?? null,
        });
      }
      slots = built;
    }

    const previous = this.state;

    this.state = { ...next, active: active < next.hunks.length ? active : -1, slots };
    if (
      previous.slots !== slots ||
      previous.hunks !== this.state.hunks ||
      previous.entry !== this.state.entry
    ) {
      this.draw();
    }
    for (const listener of this.listeners) listener();
  }

  private draw(): void {
    const { entry, hunks, slots } = this.state;
    const shownHunks = entry === undefined ? [] : hunks;
    const count = entry === undefined ? undefined : shownHunks.length;

    if (count !== this.countShown) {
      this.countShown = count;
      this.input.onCount?.(count);
    }

    const only = shownHunks.length === 1 ? shownHunks[0] : undefined;
    const every =
      only !== undefined &&
      only.start === 0 &&
      only.removed.length === 0 &&
      only.added.length === splitLines(this.currentText()).length;
    const text = reviewSheetText(
      every
        ? []
        : shownHunks.flatMap((hunk) => hunk.added.map((_, offset) => hunk.start + offset + 1)),
      every,
      [...slots].flatMap(([line, slot]) => {
        const hunk = slot.hunk === null ? undefined : shownHunks[slot.hunk];

        return hunk !== undefined && hunk.removed.length > 0 && slot.comment === null ? [line] : [];
      }),
    );

    if (text !== this.sheetText && this.sheet !== undefined) {
      this.sheetText = text;
      this.sheet.replaceSync(text);
    }

    const lines = [...slots.keys()].toSorted((left, right) => left - right);
    const viewer = this.input.viewer();
    const item = viewer?.getItem(this.input.path);

    if (viewer === null || item?.type !== "file") return;
    const held = (item.annotations ?? []).map((annotation) => annotation.lineNumber);

    if (held.length === lines.length && held.every((line, index) => line === lines[index])) return;
    this.annotationVersion = Math.max(this.annotationVersion, item.version ?? 0) + 1;
    const annotations: LineAnnotation[] = lines.map((lineNumber) => ({ lineNumber }));

    viewer.updateItem({ ...item, annotations, version: this.annotationVersion });
  }
}
