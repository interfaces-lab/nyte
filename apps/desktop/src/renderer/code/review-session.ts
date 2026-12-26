import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ReviewFile } from "@nyte-ai/sdk/server";
import type { FileContents } from "@nyte-ai/ui/diffs";
import type { EditorSelection } from "@nyte-ai/ui/diffs/edit";
import { toast } from "@nyte-ai/ui/toast";
import { errorMessage } from "../../shared/error-message.ts";
import { addCommentToChat } from "../shared/comment-box.tsx";
import type { CommentLines } from "../shared/comment-box.tsx";
import { adoptSheet } from "../editing/pierre-editor.ts";
import type { AnnotationLines } from "./annotation-lines.ts";
import type { ReviewFeed, ReviewJump } from "./review-feed.ts";
import {
  agentEdit,
  hunkAtLine,
  keptBase,
  pendingHunks,
  sameHunk,
  splitLines,
} from "./review-hunks.ts";
import type { ReviewHunk } from "./review-hunks.ts";

export interface CommentDraft {
  readonly lines: CommentLines;
  readonly anchor: number;
  readonly place: "before" | "after";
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
  /** The file on disk holds edits that the unsaved text here doesn't. */
  readonly conflict: boolean;
  /** The server can undo an edit. One of an earlier version can't. */
  readonly undoes: boolean;
}

export interface DocumentReview {
  readonly hunks: () => readonly ReviewHunk[] | undefined;
  readonly caretLine: () => number | undefined;
  readonly keep: () => void;
  readonly undo: () => void;
  readonly comment: () => void;
  readonly jumpTo: (index: number) => void;
}

export interface ReviewSessionInput {
  readonly connection: Pick<Connection, "call" | "supports">;
  readonly folder: string;
  readonly path: string;
  readonly feed: ReviewFeed | null;
  readonly editor: () =>
    | {
        getText(): string;
        getFile(): FileContents | undefined;
        getViewState(): { readonly selections?: EditorSelection[] };
      }
    | undefined;
  readonly annotations: AnnotationLines;
  readonly onCount?: (count: number | undefined) => void;
  readonly onRemoved?: () => void;
  /** The text while no editor holds it. */
  readonly text?: () => string;
  /** Edits show in the source alone. Called when one is asked for while the source isn't shown. */
  readonly onShowSource?: () => void;
}

const IDLE: ReviewState = {
  entry: undefined,
  hunks: [],
  active: -1,
  caret: undefined,
  comment: null,
  slots: new Map(),
  busy: false,
  conflict: false,
  undoes: true,
};

export const UNDO_NEEDS_UPDATE = "Update the Nyte server to undo an agent’s edits.";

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

interface ReviewedDocument {
  /** Runs `work` with the version of the text once the server has all of it. */
  readonly atVersion: <Answer>(
    work: (document: { readonly id?: string; readonly document: number }) => Promise<Answer>,
  ) => Promise<Answer>;
  readonly scrollToLine: (line: number) => void;
}

export class ReviewSession {
  private state: ReviewState = IDLE;
  private readonly listeners = new Set<() => void>();
  private readonly sheet: CSSStyleSheet | undefined =
    typeof CSSStyleSheet === "function" ? new CSSStyleSheet() : undefined;
  private sheetText = "";
  private hover = -1;
  private saved: string | undefined;
  private scheduled = false;
  private countShown: number | undefined | null = null;
  commentWords = "";

  private readonly input: ReviewSessionInput;
  private loaded = "";
  private document: ReviewedDocument | undefined;

  constructor(input: ReviewSessionInput) {
    this.input = input;
  }

  bind(document: ReviewedDocument): void {
    this.document = document;
  }

  opened(text: string): void {
    this.loaded = text;
  }

  setCommentWords(words: string): void {
    this.commentWords = words;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly get = (): ReviewState => this.state;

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

  edited(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      this.recompute(this.state.entry);
    });
  }

  clean(text: string): void {
    this.saved = text;
    this.edited();
  }

  conflicted(conflict: boolean): void {
    if (conflict !== this.state.conflict) this.set({ conflict });
  }

  showSource(): void {
    this.input.feed?.requestJump(this.input.path, "first");
  }

  private sourceShown(): boolean {
    return this.input.editor() !== undefined;
  }

  attach(host: HTMLElement): void {
    if (this.sheet !== undefined) adoptSheet(host, this.sheet);
  }

  attached(): void {
    this.recompute(this.state.entry);
    this.draw();
  }

  caretMoved(selections: readonly EditorSelection[] | undefined): void {
    const primary = selections?.at(-1);
    const head =
      primary === undefined ? undefined : primary.direction === -1 ? primary.start : primary.end;

    this.set({ caret: head?.line });
  }

  pointerAt(hunk: number): void {
    if (hunk === this.hover) return;
    this.hover = hunk;
    this.set({});
  }

  keep(index: number): void {
    void this.act(index, (hunk, entry) => this.keepPath(keptBase(entry.base, hunk)));
  }

  undo(index: number): void {
    void this.act(index, (hunk, entry) => this.takeOut(entry, hunk));
  }

  keepFile(): void {
    void this.run(() => this.keepPath());
  }

  undoFile(): void {
    const entry = this.state.entry;

    if (entry === undefined || entry.too_large === true) return;
    void this.run(() => this.takeOut(entry));
  }

  private async takeOut(entry: ReviewFile, hunk?: ReviewHunk): Promise<void> {
    const { folder, path, connection } = this.input;

    if (!this.state.undoes) throw new Error(UNDO_NEEDS_UPDATE);
    try {
      const undone = await this.document?.atVersion(async (document) => {
        const edit = hunk && agentEdit(entry.base ?? "", this.saved ?? this.currentText(), hunk);

        if (hunk !== undefined && edit === undefined) return this.tellItChanged();

        return connection.call("review.undo", {
          folder,
          path,
          version: entry.version,
          ...document,
          ...(edit !== undefined && { edit }),
        });
      });

      if (undone?.removed === true) this.input.onRemoved?.();
      if (undone?.left === undefined) return;
      toast.add({
        type: "warning",
        title: hunk === undefined ? "Some edits are still there" : "The edit is still there",
        description:
          "You changed the same lines and haven’t saved that. Save or discard your changes first.",
      });
    } catch (cause) {
      if (!(cause instanceof ServerError && cause.code === "conflict")) throw cause;
      this.tellItChanged();
    }
  }

  private tellItChanged(): void {
    toast.add({
      type: "error",
      title: "The file changed under this edit",
      description: "Try again on the edit as it is now.",
    });
  }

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

  closeComment(): void {
    this.commentWords = "";
    this.set({ comment: null });
  }

  sendComment(words: string): boolean {
    const draft = this.state.comment;

    if (draft === null) return false;
    const added = addCommentToChat({
      path: `${this.input.folder.replace(/\/+$/u, "")}/${this.input.path}`,
      lines: draft.lines,
      code: draft.code,
      words,
    });

    if (!added) return false;
    this.closeComment();

    return true;
  }

  jumpTo(index: number): void {
    const hunk = this.state.hunks[index];

    if (hunk === undefined) return;
    if (!this.sourceShown()) {
      this.showSource();

      return;
    }
    this.hover = -1;
    this.document?.scrollToLine(hunk.start + 1);
    this.set({ caret: hunk.start });
  }

  readonly handle: DocumentReview = {
    hunks: () => (this.state.entry === undefined ? undefined : this.state.hunks),
    caretLine: () => this.state.caret,
    keep: () => {
      if (!this.sourceShown()) return this.showSource();
      const index = hunkAtLine(this.state.hunks, this.state.caret ?? -1);

      if (index >= 0) this.keep(index);
    },
    undo: () => {
      if (!this.sourceShown()) return this.showSource();
      const index = hunkAtLine(this.state.hunks, this.state.caret ?? -1);

      if (index >= 0) this.undo(index);
    },
    comment: () => {
      if (this.sourceShown()) this.openComment();
      else this.showSource();
    },
    jumpTo: (index) => this.jumpTo(index),
  };

  private takeJump(): void {
    if (this.state.entry === undefined) return;
    if (!this.sourceShown()) {
      if (this.input.feed?.awaitsJump(this.input.path) === true) this.input.onShowSource?.();

      return;
    }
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
    work: (hunk: ReviewHunk, entry: ReviewFile) => Promise<void>,
  ): Promise<void> {
    const shown = this.state.hunks[index];

    await this.run(async () => {
      const entry = this.state.entry;
      const fresh =
        entry === undefined
          ? []
          : pendingHunks({ base: entry.base, current: this.currentText(), saved: this.saved });
      const hunk = shown === undefined ? undefined : fresh.find((found) => sameHunk(found, shown));

      if (entry === undefined || hunk === undefined) {
        this.tellItChanged();

        return;
      }
      await work(hunk, entry);
    });
  }

  private currentText(): string {
    const editor = this.input.editor();

    return editor?.getFile() === undefined
      ? (this.input.text?.() ?? this.loaded)
      : editor.getText();
  }

  private recompute(entry: ReviewFile | undefined): void {
    const hunks =
      entry === undefined || entry.too_large === true
        ? []
        : pendingHunks({ base: entry.base, current: this.currentText(), saved: this.saved });
    const undoes = this.input.connection.supports("review.undo");
    const same =
      entry === this.state.entry &&
      undoes === this.state.undoes &&
      hunks.length === this.state.hunks.length &&
      hunks.every((hunk, index) => {
        const held = this.state.hunks[index];

        return held !== undefined && held.start === hunk.start && sameHunk(held, hunk);
      });

    if (!same) this.set({ entry, hunks, undoes });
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

    this.input.annotations.set(this, slots.keys());
  }
}
