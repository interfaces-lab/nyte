import { adoptSheet } from "./pierre-editor.ts";
import { listenerSet } from "../lib/listener-set.ts";

export type SlotKind = "test" | "debug" | "fold";

const KINDS: readonly SlotKind[] = ["debug", "test", "fold"];

const NO_LINES: ReadonlySet<number> = new Set();

const LANE = 14;

/** The slot a line's gutter has for a control of this kind. */
export function gutterSlot(kind: SlotKind, line: number): string {
  return `nyte-${kind}-${String(line)}`;
}

const mark = (kind: SlotKind): string => `data-nyte-${kind}`;

function slotCss(kind: SlotKind, start: number): string {
  return `
slot[${mark(kind)}] {
  position: absolute;
  inset-block-start: 0;
  inset-inline-start: ${String(start)}px;
  z-index: 2;
  display: flex;
  align-items: center;
  height: 1lh;
}`;
}

function sheetCss(lane: boolean, tests: boolean): string {
  const start = lane ? LANE : 0;

  return [
    lane ? slotCss("debug", -2) : "",
    lane ? `[data-column-number] { padding-inline-start: calc(2ch + ${String(LANE)}px); }` : "",
    tests ? slotCss("test", start - 3) : "",
    lane || tests
      ? `[data-disable-line-numbers] :is([data-column-number], [data-gutter-buffer]) { min-width: ${String(start + (tests ? 20 : 4))}px; }`
      : "",
  ].join("\n");
}

/**
 * The slots in the gutter of one document as it is drawn, for the controls of its tests, its
 * breakpoints and its folds. The editor draws the lines in view, so the slots follow what it draws.
 */
export class GutterSlots {
  private readonly listeners = listenerSet();

  private readonly sheet: CSSStyleSheet | undefined =
    typeof CSSStyleSheet === "function" ? new CSSStyleSheet() : undefined;

  private sheetText = "";

  private readonly lines = new Map<SlotKind, ReadonlySet<number>>();

  private readonly shown = new Map<SlotKind, ReadonlySet<number>>();

  private laned = false;

  private observer: MutationObserver | undefined;

  private frame: number | undefined;

  private at: HTMLElement | undefined;

  readonly subscribe = (listener: () => void): (() => void) => this.listeners.subscribe(listener);

  /** The document as it is drawn, which the controls in its gutter are slotted into. */
  get host(): HTMLElement | undefined {
    return this.at;
  }

  /** The lines with a slot of this kind that are drawn now. */
  drawn(kind: SlotKind): ReadonlySet<number> {
    return this.shown.get(kind) ?? NO_LINES;
  }

  attach(host: HTMLElement): void {
    const root = host.shadowRoot;

    if (root === null || host === this.at) return;
    if (this.sheet !== undefined) adoptSheet(host, this.sheet);
    this.observer?.disconnect();
    this.observer = new MutationObserver(() => this.schedule());
    this.observer.observe(root, { childList: true, subtree: true });
    this.at = host;
    this.listeners.notify();
    this.schedule();
  }

  /** Makes room for breakpoints, in a file whose program can be debugged. */
  lane(on: boolean): void {
    if (on === this.laned) return;
    this.laned = on;
    this.style();
  }

  set(kind: SlotKind, lines: ReadonlySet<number>): void {
    if (lines.symmetricDifference(this.lines.get(kind) ?? NO_LINES).size === 0) return;
    this.lines.set(kind, lines);
    this.style();
    this.schedule();
  }

  stop(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }

  private style(): void {
    const css = sheetCss(this.laned, (this.lines.get("test")?.size ?? 0) > 0);

    if (css === this.sheetText || this.sheet === undefined) return;
    this.sheetText = css;
    this.sheet.replaceSync(css);
  }

  private schedule(): void {
    if (this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.place();
    });
  }

  private place(): void {
    const root = this.at?.shadowRoot;

    if (root === null || root === undefined) return;
    const drawn = new Map(KINDS.map((kind) => [kind, new Set<number>()]));

    for (const cell of root.querySelectorAll("[data-column-number]")) {
      const line = Number(cell.getAttribute("data-column-number"));

      for (const kind of KINDS) {
        const held = cell.querySelector<HTMLSlotElement>(`slot[${mark(kind)}]`);

        if (this.lines.get(kind)?.has(line) !== true) {
          held?.remove();
          continue;
        }
        drawn.get(kind)?.add(line);
        if (held !== null) {
          if (held.name !== gutterSlot(kind, line)) held.name = gutterSlot(kind, line);
          continue;
        }
        cell.append(slotFor(kind, line));
      }
    }
    let changed = false;

    for (const [kind, lines] of drawn) {
      if (lines.symmetricDifference(this.drawn(kind)).size === 0) continue;
      this.shown.set(kind, lines);
      changed = true;
    }
    if (changed) this.listeners.notify();
  }
}

function slotFor(kind: SlotKind, line: number): HTMLSlotElement {
  const slot = document.createElement("slot");

  slot.name = gutterSlot(kind, line);
  slot.setAttribute(mark(kind), "");
  // WARNING: without this a press selects the line, and takes the focus from the text.
  for (const press of ["pointerdown", "mousedown"]) {
    slot.addEventListener(press, (event) => {
      event.stopPropagation();
      event.preventDefault();
    });
  }

  return slot;
}
