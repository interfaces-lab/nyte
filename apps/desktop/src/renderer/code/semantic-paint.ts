import { textmateEditorThemes } from "@nyte-ai/ui/code-themes";
import { getHighlighterIfLoaded } from "@nyte-ai/ui/diffs";
import type { EditorChange } from "@nyte-ai/ui/diffs/edit";
import { PIERRE_EDITOR_HIGHLIGHTER_OPTIONS } from "@nyte-ai/ui/worker-pool";
import { decodeSemanticTokens, semanticColor, shiftSemanticLines } from "./semantic-tokens.ts";
import type {
  EncodedSemanticTokens,
  SemanticColors,
  SemanticLines,
  SemanticToken,
} from "./semantic-tokens.ts";

const REFRESH_MS = 250;

const NO_TOKENS: readonly SemanticToken[] = [];

const sheet = new CSSStyleSheet();

interface Painted {
  readonly line: number;
  readonly text: string;
  readonly tokens: readonly SemanticToken[];
  readonly generation: number;
  readonly ranges: readonly { readonly highlight: Highlight; readonly range: StaticRange }[];
}

export interface SemanticSource {
  readonly fetch: (signal: AbortSignal) => Promise<EncodedSemanticTokens>;
  readonly flush: () => Promise<void>;
  readonly version: () => number | undefined;
  readonly lineText: (line: number) => string | undefined;
  readonly colors: () => { readonly key: string; readonly colors: SemanticColors } | undefined;
}

export class SemanticColoring {
  private readonly source: SemanticSource;

  private lines: SemanticLines = new Map();

  private root: ShadowRoot | undefined;

  private observer: MutationObserver | undefined;

  private painted = new Map<Element, Painted>();

  private generation = 0;

  private themeKey: string | undefined;

  private frame: number | undefined;

  private timer: ReturnType<typeof setTimeout> | undefined;

  private request: AbortController | undefined;

  constructor(source: SemanticSource) {
    this.source = source;
  }

  attach(host: Element): void {
    const root = host.shadowRoot;

    if (root === null || root === this.root) return;
    this.observer?.disconnect();
    this.root = root;
    this.unpaintAll();

    if (!root.adoptedStyleSheets.includes(sheet)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    }

    this.observer = new MutationObserver(() => this.schedulePaint());
    this.observer.observe(root, { childList: true, subtree: true, characterData: true });
    this.refresh(0);
  }

  edited(changes: readonly Pick<EditorChange, "range" | "text">[]): void {
    this.lines = shiftSemanticLines(this.lines, changes);
    this.schedulePaint();
    this.refresh();
  }

  refresh(delay = REFRESH_MS): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.load().catch(() => undefined), delay);
  }

  dispose(): void {
    clearTimeout(this.timer);
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.request?.abort();
    this.observer?.disconnect();
    this.root = undefined;
    this.unpaintAll();
  }

  private paint(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    const root = this.root;

    if (root === undefined) return;
    const colors = this.source.colors();

    if (colors?.key !== this.themeKey) {
      this.themeKey = colors?.key;
      this.generation += 1;
    }

    const seen = new Set<Element>();

    for (const element of root.querySelectorAll("[data-line]")) {
      const line = Number(element.getAttribute("data-line")) - 1;

      seen.add(element);
      const tokens = this.lines.get(line) ?? NO_TOKENS;
      const text = element.textContent ?? "";
      const was = this.painted.get(element);

      if (
        was !== undefined &&
        was.line === line &&
        was.text === text &&
        was.tokens === tokens &&
        was.generation === this.generation &&
        was.ranges.every(
          ({ range }) => range.startContainer.isConnected && range.endContainer.isConnected,
        )
      ) {
        continue;
      }
      if (was !== undefined) unpaint(was);
      this.painted.set(element, this.paintLine(element, line, text, tokens, colors?.colors));
    }

    for (const [element, was] of this.painted) {
      if (seen.has(element)) continue;
      unpaint(was);
      this.painted.delete(element);
    }
  }

  private async load(): Promise<void> {
    this.request?.abort();
    const request = new AbortController();
    this.request = request;

    await this.source.flush();
    const before = this.source.version();
    const encoded = await this.source.fetch(request.signal);

    if (request.signal.aborted || this.source.version() !== before) return;
    this.lines = decodeSemanticTokens(encoded);
    this.paint();
  }

  private schedulePaint(): void {
    if (this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => this.paint());
  }

  private paintLine(
    element: Element,
    line: number,
    text: string,
    tokens: readonly SemanticToken[],
    colors: SemanticColors | undefined,
  ): Painted {
    const painted = { line, text, tokens, generation: this.generation };
    const expected = this.source.lineText(line);
    const drawn = text.endsWith("\n") ? text.slice(0, -1) : text;

    if (colors === undefined || tokens.length === 0 || expected !== drawn) {
      return { ...painted, ranges: [] };
    }

    const ranges: { readonly highlight: Highlight; readonly range: StaticRange }[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    let offset = 0;

    for (const token of tokens) {
      const color = semanticColor(colors, token);

      if (color === undefined) continue;
      const end = token.character + token.length;

      while (node !== null && offset + (node.nodeValue?.length ?? 0) <= token.character) {
        offset += node.nodeValue?.length ?? 0;
        node = walker.nextNode();
      }

      if (node === null) break;
      const startNode = node;
      const startOffset = token.character - offset;
      let endNode = node;
      let endOffset = offset;

      while (endNode !== null && endOffset + (endNode.nodeValue?.length ?? 0) < end) {
        endOffset += endNode.nodeValue?.length ?? 0;
        const next = walker.nextNode();

        if (next === null) break;
        endNode = next;
      }

      node = endNode;
      offset = endOffset;
      const range = new StaticRange({
        startContainer: startNode,
        startOffset,
        endContainer: endNode,
        endOffset: end - endOffset,
      });
      const highlight = highlightFor(color);

      highlight.add(range);
      ranges.push({ highlight, range });
    }

    return { ...painted, ranges };
  }

  private unpaintAll(): void {
    for (const was of this.painted.values()) unpaint(was);
    this.painted.clear();
  }
}

export function editorSemanticColors(input: {
  readonly mode: "light" | "dark";
  readonly theme: { readonly light: string; readonly dark: string };
}): { readonly key: string; readonly colors: SemanticColors } | undefined {
  const name = input.mode === "dark" ? input.theme.dark : input.theme.light;
  const colors =
    name === PIERRE_EDITOR_HIGHLIGHTER_OPTIONS.theme[input.mode]
      ? textmateEditorThemes[input.mode].semanticTokenColors
      : getHighlighterIfLoaded({ theme: input.theme })?.getTheme(name).textmate
          ?.semanticTokenColors;

  return colors === undefined ? undefined : { key: name, colors };
}

function unpaint(was: Painted): void {
  for (const { highlight, range } of was.ranges) highlight.delete(range);
}

function highlightFor(color: string): Highlight {
  const name = `nyte-semantic-${color.slice(1)}`;
  const known = CSS.highlights.get(name);

  if (known !== undefined) return known;
  const highlight = new Highlight();

  CSS.highlights.set(name, highlight);
  sheet.insertRule(`::highlight(${name}) { color: ${color}; }`, sheet.cssRules.length);

  return highlight;
}
