import type { SearchParams } from "@nyte-ai/ui/diffs";
import type { Editor, EditorChange, Marker } from "@nyte-ai/ui/diffs/edit";
import { radius } from "@nyte-ai/ui/styles/schema.stylex";
import { motion, role } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";
import { listenerSet } from "../lib/listener-set.ts";
import { gutterSlot } from "./gutter-slots.ts";
import type { GutterSlots } from "./gutter-slots.ts";
import { adoptSheet } from "./pierre-editor.ts";

/** Lines counted from 0: a fold keeps `start` in view and hides `start + 1` through `end`. */
export interface Fold {
  readonly start: number;
  readonly end: number;
}

/** What the fold keys and the command menu ask for. */
export type FoldCommand = "fold" | "unfold" | "fold-all" | "unfold-all";

/** Where a document's folds come from, and the editor that shows them. */
export interface FoldSource {
  /** The ranges the language server says can fold, once it has the text. */
  readonly fetch: (signal: AbortSignal) => Promise<readonly Fold[]>;
  readonly editor: () => Editor<"file"> | undefined;
}

/** What the gutter controls draw. */
export interface FoldView {
  readonly host: HTMLElement | undefined;
  readonly ranges: readonly Fold[];
  /** The first lines of the folded ranges. */
  readonly folded: ReadonlySet<number>;
  /** The lines, counted from 1, whose fold control has a slot drawn now. */
  readonly drawn: ReadonlySet<number>;
}

const FOLD_COMMANDS: readonly FoldCommand[] = ["fold", "unfold", "fold-all", "unfold-all"];

/** A command name as a fold command, or undefined for any other command. */
export function foldCommand(name: string): FoldCommand | undefined {
  return FOLD_COMMANDS.find((command) => command === name);
}

/** The folds of a document, for as long as the component that shows it is mounted. */
export function useCodeFolding(source: FoldSource, slots: GutterSlots): CodeFolding {
  const [folding] = useState(() => new CodeFolding(source, slots));

  useMountEffect(() => () => folding.dispose());

  return folding;
}

const REFRESH_MS = 500;

const SEARCH_LIMIT = 10_000;

const NO_LINES: ReadonlySet<number> = new Set();

/**
 * The folds of one document: the ranges its language server offers, the lines they hide in the
 * editor, the controls in its gutter, the placeholder on a folded line, and the fold commands. A
 * placeholder is marked when an error or a find match is inside its fold.
 */
export class CodeFolding {
  private readonly source: FoldSource;

  private readonly slots: GutterSlots;

  private readonly listeners = listenerSet();

  private readonly sheet: CSSStyleSheet | undefined =
    typeof CSSStyleSheet === "function" ? new CSSStyleSheet() : undefined;

  private sheetText = "";

  private ranges: readonly Fold[] = [];

  private folds: readonly Fold[] = [];

  private hidden: ReadonlySet<number> = NO_LINES;

  private errors: ReadonlySet<number> = NO_LINES;

  private search: SearchParams | undefined;

  private view: FoldView;

  private timer: ReturnType<typeof setTimeout> | undefined;

  private request: AbortController | undefined;

  private stopSlots: () => void;

  constructor(source: FoldSource, slots: GutterSlots) {
    this.source = source;
    this.slots = slots;
    this.view = { host: undefined, ranges: [], folded: NO_LINES, drawn: NO_LINES };
    this.stopSlots = slots.subscribe(() => this.publish());
  }

  readonly subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  readonly get = (): FoldView => this.view;

  /** The document as it is drawn: the gutter controls and the placeholder go into it. */
  attach(host: HTMLElement): void {
    this.slots.attach(host);
    if (this.sheet !== undefined) adoptSheet(host, this.sheet);
  }

  /** An editor took the document: it hides the lines kept folded, and the ranges are asked again. */
  attached(editor: Pick<Editor, "setHiddenLines">): void {
    if (this.hidden.size > 0) editor.setHiddenLines(this.hidden);
    this.refresh(0);
  }

  /** Moves the ranges and the folds with an edit, and asks the server again once typing stops. */
  edited(changes: readonly EditorChange[]): void {
    if (
      changes.some(({ range, text }) => range.start.line !== range.end.line || text.includes("\n"))
    ) {
      this.ranges = shiftFolds(this.ranges, changes);
      this.apply(shiftFolds(this.folds, changes));
    }
    this.refresh();
  }

  /** The caret, a find match or Go to Line landed on a hidden line: the folds around it open. */
  readonly revealed = (line: number): void => {
    this.apply(this.folds.filter((fold) => !(fold.start < line && line <= fold.end)));
  };

  /** The document's problems: an error inside a fold marks its placeholder. */
  showProblems(markers: readonly Marker[]): void {
    this.errors = new Set(
      markers.flatMap((marker) => (marker.severity === "error" ? [marker.start.line] : [])),
    );
    this.restyle();
  }

  /** What find looks for, or undefined once it closes: a match inside a fold marks its placeholder. */
  readonly showSearch = (search: SearchParams | undefined): void => {
    this.search = search === undefined || search.text === "" ? undefined : search;
    this.restyle();
  };

  /** Asks the language server for the ranges again, after a pause. */
  refresh(delay = REFRESH_MS): void {
    clearTimeout(this.timer);
    this.request?.abort();
    this.timer = setTimeout(() => void this.load().catch(() => undefined), delay);
  }

  /** Runs the fold command a key asks for, ⌥⌘[ or ⌥⌘] (Ctrl+Alt off a Mac) with ⇧ for all; whether it was one. */
  keyDown(
    event: Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "code">,
    mac: boolean,
  ): boolean {
    const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const bracket =
      event.code === "BracketLeft" ? "fold" : event.code === "BracketRight" ? "unfold" : undefined;

    if (!primary || !event.altKey || bracket === undefined) return false;
    this.run(event.shiftKey ? `${bracket}-all` : bracket);

    return true;
  }

  /** Folds or unfolds the innermost block at the caret, or every block. */
  run(command: FoldCommand): void {
    const line = this.caretLine();

    switch (command) {
      case "fold":
      case "unfold": {
        const folded = command === "unfold";
        const range = this.ranges.findLast(
          (candidate) =>
            line !== undefined &&
            candidate.start <= line &&
            line <= candidate.end &&
            this.view.folded.has(candidate.start) === folded,
        );

        if (range !== undefined) this.toggle(range.start);
        break;
      }
      case "fold-all":
        this.apply(this.ranges);
        break;
      case "unfold-all":
        this.apply([]);
        break;
    }
  }

  /** Folds or unfolds the range that starts on a line. */
  toggle(start: number): void {
    const range = this.ranges.find((candidate) => candidate.start === start);

    if (this.view.folded.has(start)) this.apply(this.folds.filter((fold) => fold.start !== start));
    else if (range !== undefined) this.apply([...this.folds, range]);
  }

  /** A press on a placeholder unfolds its line, and goes no further. */
  pointerDown(event: PointerEvent): void {
    const target = event.composedPath()[0];

    if (!(target instanceof HTMLElement) || target.nextElementSibling !== null) return;
    const line = Number(target.parentElement?.dataset["line"]) - 1;
    const text = document.createRange();

    text.selectNodeContents(target);
    if (!this.view.folded.has(line) || event.clientX <= text.getBoundingClientRect().right) return;
    event.preventDefault();
    event.stopPropagation();
    this.toggle(line);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.request?.abort();
    this.stopSlots();
  }

  private async load(): Promise<void> {
    const request = new AbortController();

    this.request = request;
    const ranges = await this.source.fetch(request.signal);

    if (request.signal.aborted) return;
    const byStart = new Map(ranges.map((range) => [range.start, range]));

    this.ranges = ranges;
    this.apply(this.folds.flatMap((fold) => byStart.get(fold.start) ?? []));
  }

  private apply(folds: readonly Fold[]): void {
    const hidden = new Set<number>();

    for (const fold of folds) {
      for (let line = fold.start + 1; line <= fold.end; line += 1) hidden.add(line);
    }
    this.folds = folds;
    this.slots.set("fold", new Set(this.ranges.map((range) => range.start + 1)));
    if (hidden.symmetricDifference(this.hidden).size > 0) {
      this.hidden = hidden;
      this.source.editor()?.setHiddenLines(hidden);
      this.caretToHeader();
    }
    this.publish();
    this.restyle();
  }

  private caretLine(): number | undefined {
    return this.source.editor()?.getViewState().selections?.at(-1)?.end.line;
  }

  private caretToHeader(): void {
    const editor = this.source.editor();
    let line = this.caretLine();

    if (editor === undefined || line === undefined || !this.hidden.has(line)) return;
    while (this.hidden.has(line)) line -= 1;
    const at = { line, character: editor.getEditState()?.document.getLineLength(line) ?? 0 };

    editor.setSelections([{ start: at, end: at, direction: "none" }]);
  }

  private publish(): void {
    this.view = {
      host: this.slots.host,
      ranges: this.ranges,
      folded: new Set(this.folds.map((fold) => fold.start)),
      drawn: this.slots.drawn("fold"),
    };
    this.listeners.notify();
  }

  private restyle(): void {
    if (this.sheet === undefined) return;
    const shown = this.folds.filter((fold) => !this.hidden.has(fold.start));
    const holding = (lines: ReadonlySet<number>) =>
      shown.filter((fold) => [...lines].some((line) => fold.start < line && line <= fold.end));
    const matches = shown.length === 0 ? NO_LINES : this.matchLines();
    const placeholder = " > :last-child::after";
    const css = [
      this.ranges.length > 0 ? CONTROL_CSS : "",
      foldRule(
        this.folds,
        (line) => `slot[name="${gutterSlot("fold", line)}"]`,
        " { opacity: 1; }",
      ),
      foldRule(shown, row, `${placeholder} { ${PLACEHOLDER_STYLE} }`),
      foldRule(holding(this.errors), row, `${placeholder} { ${ERROR_STYLE} }`),
      foldRule(holding(matches), row, `${placeholder} { ${MATCH_STYLE} }`),
    ].join("\n");

    if (css === this.sheetText) return;
    this.sheetText = css;
    this.sheet.replaceSync(css);
  }

  private matchLines(): ReadonlySet<number> {
    const document = this.source.editor()?.getEditState()?.document;

    if (this.search === undefined || document === undefined) return NO_LINES;
    const lines = new Set<number>();

    document.search(this.search, SEARCH_LIMIT, (...[, , line]) => lines.add(line));

    return lines;
  }
}

function shiftFolds(folds: readonly Fold[], changes: readonly EditorChange[]): readonly Fold[] {
  return folds.flatMap((fold) => {
    let shift = 0;
    let grow = 0;

    for (const { range, text } of changes) {
      const from = range.start.line;
      const to = range.end.line;
      const added = text.split("\n").length - 1 - (to - from);

      if (to < fold.start) shift += added;
      else if (from > fold.start && to <= fold.end) grow += added;
      else if (from <= fold.end && (added !== 0 || from !== fold.start || to !== fold.start)) {
        return [];
      }
    }

    return fold.end + grow > fold.start
      ? [{ start: fold.start + shift, end: fold.end + shift + grow }]
      : [];
  });
}

const CONTROL_CSS = `
[data-column-number] { padding-inline-end: calc(1ch + 14px); }
slot[data-nyte-fold] {
  position: absolute;
  inset-block-start: 0;
  inset-inline-end: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  height: 1lh;
  opacity: 0;
  transition: opacity ${motion.durationFast} ${motion.easeOut};
}
[data-gutter]:hover slot[data-nyte-fold] { opacity: 1; }`;

const PLACEHOLDER_STYLE = `content: "⋯"; margin-inline-start: 1ch; padding-inline: 0.5ch; border-radius: ${radius.indicator}; background-color: ${role.fillSecondary}; color: ${role.contentSecondary}; cursor: pointer;`;

const ERROR_INK = "var(--diffs-editor-error-fg, var(--diffs-deletion-base))";

const ERROR_STYLE = `background-color: color-mix(in srgb, ${ERROR_INK} 22%, transparent); color: ${ERROR_INK};`;

const MATCH_STYLE =
  "background-color: var(--diffs-search-match-color); color: var(--diffs-search-text-color);";

function row(line: number): string {
  return `[data-line="${String(line)}"]`;
}

function foldRule(
  folds: readonly Fold[],
  selector: (line: number) => string,
  rest: string,
): string {
  if (folds.length === 0) return "";

  return `:is(${folds.map((fold) => selector(fold.start + 1)).join(", ")})${rest}`;
}
