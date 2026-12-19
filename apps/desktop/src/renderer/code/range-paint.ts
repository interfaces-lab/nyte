import { role } from "@nyte-ai/ui/styles/vars.stylex";
import type { LspRange } from "./lsp.ts";

/** The marks an editor paints over its text with the CSS Custom Highlight API. */
export type RangeMark = "symbol-read" | "symbol-write" | "snippet-placeholder";

const MARKS: Readonly<Record<RangeMark, string>> = {
  "symbol-read": `var(--nyte-editor-word-highlight, ${role.fillSecondary})`,
  "symbol-write": `var(--nyte-editor-word-highlight-strong, ${role.fillPrimary})`,
  "snippet-placeholder": `var(--nyte-editor-snippet-placeholder, ${role.fillTertiary})`,
};

interface LineSpan {
  readonly line: number;
  readonly start: number;
  readonly end: number;
}

let sheet: CSSStyleSheet | undefined;

function markSheet(): CSSStyleSheet {
  if (sheet === undefined) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(
      Object.entries(MARKS)
        .map(([mark, color]) => `::highlight(nyte-${mark}) { background-color: ${color}; }`)
        .join("\n"),
    );
  }

  return sheet;
}

function textRange(element: Element, start: number, end: number): StaticRange | undefined {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let startNode: Node | undefined;
  let startOffset = 0;

  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const length = node.nodeValue?.length ?? 0;

    if (startNode === undefined && start < offset + length) {
      startNode = node;
      startOffset = start - offset;
    }
    if (startNode !== undefined && end <= offset + length) {
      return new StaticRange({
        startContainer: startNode,
        startOffset,
        endContainer: node,
        endOffset: end - offset,
      });
    }
    offset += length;
  }

  return undefined;
}

/**
 * Paints marks such as the other uses of the symbol under the caret over an editor's rendered lines, and paints
 * them again as Pierre redraws lines. A line whose drawn text isn't the document's yet is left bare.
 */
export class RangePainter {
  private readonly lineText: (line: number) => string | undefined;

  private root: ShadowRoot | undefined;

  private observer: MutationObserver | undefined;

  private frame: number | undefined;

  private readonly marks = new Map<RangeMark, readonly LineSpan[]>();

  private painted: { readonly highlight: Highlight; readonly range: StaticRange }[] = [];

  /** `lineText` reads a line of the document, or undefined past its end. */
  constructor(lineText: (line: number) => string | undefined) {
    this.lineText = lineText;
  }

  /**
   * Paints into the shadow root of `host`, the editor's element, and repaints whenever its lines change. Does
   * nothing where the browser lacks the CSS Custom Highlight API.
   */
  attach(host: Element): void {
    const root = host.shadowRoot;

    if (
      root === null ||
      root === this.root ||
      typeof CSS === "undefined" ||
      !("highlights" in CSS) ||
      typeof Highlight !== "function"
    ) {
      return;
    }
    this.observer?.disconnect();
    this.root = root;
    const marks = markSheet();

    if (!root.adoptedStyleSheets.includes(marks)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, marks];
    }
    this.observer = new MutationObserver(() => this.schedule());
    this.observer.observe(root, { childList: true, subtree: true, characterData: true });
    this.schedule();
  }

  /** Replaces the ranges of one mark, split into the non-empty spans each line draws. */
  set(mark: RangeMark, ranges: readonly LspRange[]): void {
    const spans = ranges.flatMap((range) => {
      const parts: LineSpan[] = [];

      for (let line = range.start.line; line <= range.end.line; line += 1) {
        const length = this.lineText(line)?.length;

        if (length === undefined) break;
        const start = line === range.start.line ? Math.min(range.start.character, length) : 0;
        const end = line === range.end.line ? Math.min(range.end.character, length) : length;

        if (end > start) parts.push({ line, start, end });
      }

      return parts;
    });

    if (spans.length === 0 && (this.marks.get(mark)?.length ?? 0) === 0) return;
    this.marks.set(mark, spans);
    this.schedule();
  }

  /** Stops watching the editor and removes every mark it painted. */
  dispose(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.observer?.disconnect();
    this.observer = undefined;
    this.root = undefined;
    this.marks.clear();
    this.unpaint();
  }

  private schedule(): void {
    if (this.frame !== undefined || this.root === undefined) return;
    if (
      this.painted.length === 0 &&
      [...this.marks.values()].every((spans) => spans.length === 0)
    ) {
      return;
    }
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.paint();
    });
  }

  private unpaint(): void {
    for (const { highlight, range } of this.painted) highlight.delete(range);
    this.painted = [];
  }

  private paint(): void {
    this.unpaint();
    const root = this.root;

    if (root === undefined) return;

    for (const [mark, spans] of this.marks) {
      if (spans.length === 0) continue;
      const highlight = CSS.highlights.get(`nyte-${mark}`) ?? new Highlight();

      CSS.highlights.set(`nyte-${mark}`, highlight);

      for (const span of spans) {
        const element = root.querySelector(
          `[data-line="${String(span.line + 1)}"]:not([data-column-number])`,
        );
        const drawn = element?.textContent ?? "";

        if (element === null || drawn.replace(/\n$/u, "") !== this.lineText(span.line)) continue;
        const range = textRange(element, span.start, span.end);

        if (range === undefined) continue;
        highlight.add(range);
        this.painted.push({ highlight, range });
      }
    }
  }
}
