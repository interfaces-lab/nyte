import { createTerminal, restoreTerminal } from "./vt/index.ts";
import type {
  CellSize,
  Cursor,
  CursorStyle,
  Engine,
  Terminal,
  TerminalSettings,
} from "./vt/index.ts";
import { colorScheme, terminalAppearance } from "./terminal-appearance.ts";
import type { TerminalLink } from "./terminal-links.ts";
import { createRenderer, measureCell } from "./terminal-renderer.ts";

/** A grid of `cols` by `rows` cells of `cell` CSS pixels. */
interface GridSize {
  readonly cols: number;
  readonly rows: number;
  readonly cell: CellSize;
}

export interface TerminalSurface {
  readonly terminal: Terminal;
  readonly canvas: HTMLCanvasElement;
  cell(): CellSize;
  draw(full: boolean): void;
  fit(): void;
  /** The grid the element holds, as last measured. */
  fitted(): GridSize;
  /** Gives the terminal a new grid, reflowing its lines. */
  resize(size: GridSize): void;
  show(): void;
  hide(): void;
  focus(focused: boolean): void;
  restartBlink(): void;
  showLink(link: TerminalLink | null): void;
  /**
   * Drops the screen for a libghostty snapshot of another's, at the size it was taken; an empty
   * one starts a blank screen. `terminal` stays the same object and follows the new screen.
   */
  restore(snapshot: Uint8Array): Promise<void>;
  dispose(): void;
}

interface SurfaceOptions {
  /**
   * What sizes the grid: the element, at once, or a program's terminal, whose grid waits for `resize` until the program
   * has the new size, so output it wrote for one width never lands in a grid of another.
   */
  readonly grid: "element" | "program";
  readonly cursor: "shell" | "none" | "always";
  readonly newlineMode: boolean;
  readonly reply: (bytes: Uint8Array) => void;
  readonly title: (title: string) => void;
  readonly painted: (cursor: Cursor | null) => void;
  /** The grid the element holds changed. */
  readonly resized: () => void;
}

type Repaint = "none" | "changed" | "full";

type Restyle = "none" | "appearance" | "metrics";

const PREFERENCES = {
  scrollback: 10_000,
  cursor: { style: "bar", blink: false },
} as const satisfies {
  readonly scrollback: number;
  readonly cursor: { readonly style: CursorStyle; readonly blink: boolean };
};

export async function openTerminalSurface(
  engine: Engine,
  element: HTMLElement,
  options: SurfaceOptions,
): Promise<TerminalSurface> {
  let appearance = terminalAppearance();
  let signature = JSON.stringify(appearance);
  let ratio = window.devicePixelRatio;
  let metrics = measureCell(appearance.font, ratio);
  const canvas = document.createElement("canvas");
  canvas.style.position = "absolute";
  canvas.style.left = "0";
  canvas.style.top = "0";
  canvas.style.display = "block";
  const renderer = createRenderer(canvas);
  renderer.setFont(appearance.font, metrics);
  let shown = false;
  let focused = false;
  let tick = 0;
  let repaint: Repaint = "full";
  let restyle: Restyle = "none";
  let layoutDirty = true;
  let blinkTimer: ReturnType<typeof setInterval> | undefined;
  let blinkOn = true;
  let link: TerminalLink | null = null;
  let heldTimer: ReturnType<typeof setTimeout> | undefined;

  const cell = (): CellSize => ({ width: metrics.width / ratio, height: metrics.height / ratio });

  let fitted: GridSize = { cols: 80, rows: 24, cell: cell() };

  let grid = fitted;

  const settings = (): TerminalSettings => ({
    cell: cell(),
    scrollback: PREFERENCES.scrollback,
    palette: appearance.palette,
    cursor: PREFERENCES.cursor,
    newlineMode: options.newlineMode,
    effects: { reply: options.reply, title: options.title, colorScheme },
  });

  let current = await createTerminal(engine, {
    ...settings(),
    cols: fitted.cols,
    rows: fitted.rows,
  });

  const terminal = followCurrent(() => current);

  element.append(canvas);

  const stopBlink = (): void => {
    clearInterval(blinkTimer);
    blinkTimer = undefined;
    blinkOn = true;
  };

  const startBlink = (): void => {
    stopBlink();
    blinkTimer = setInterval(() => {
      blinkOn = !blinkOn;
      draw(false);
    }, 600);
  };

  const applyRestyle = (): void => {
    if (restyle === "none") return;
    const forced = restyle === "metrics";
    restyle = "none";
    const next = terminalAppearance();
    const nextSignature = JSON.stringify(next);
    const changed = nextSignature !== signature;

    if (!changed && !forced) return;

    if (changed) {
      if (next.scheme !== appearance.scheme) terminal.colorSchemeChanged(next.scheme);
      appearance = next;
      signature = nextSignature;
      terminal.setPalette(next.palette);
    }

    ratio = window.devicePixelRatio;
    metrics = measureCell(appearance.font, ratio);
    renderer.setFont(appearance.font, metrics);
    layoutDirty = true;
    repaint = "full";
  };

  const applyLayout = (): void => {
    if (!layoutDirty) return;

    if (!element.isConnected || element.clientWidth === 0 || element.clientHeight === 0) return;
    layoutDirty = false;
    const box = element.getBoundingClientRect();
    const width = Math.floor(box.width * ratio);
    const height = Math.floor(box.height * ratio);

    if (canvas.width !== width || canvas.height !== height) {
      renderer.resize(width, height);
      repaint = "full";
    }

    const next = {
      cols: Math.min(1000, Math.max(2, Math.floor(width / metrics.width))),
      rows: Math.min(1000, Math.max(1, Math.floor(height / metrics.height))),
      cell: cell(),
    };

    if (sameGrid(next, fitted)) return;
    fitted = next;

    if (options.grid === "element") resizeGrid(next);
    options.resized();
  };

  const resizeGrid = (size: GridSize): void => {
    if (sameGrid(size, grid)) return;
    grid = size;
    terminal.resize(size.cols, size.rows, size.cell);
    draw(true);
  };

  const paint = (): void => {
    const next = terminal.frame(repaint === "full");
    repaint = "none";

    const active = focused || options.cursor === "always";

    const shownCursor =
      options.cursor === "none" ||
      next.cursor === null ||
      (active && next.cursor.blinking && !blinkOn)
        ? "hidden"
        : active
          ? "focused"
          : "unfocused";

    renderer.paint(next, terminal.screen, {
      cursor: shownCursor,
      selection: appearance.selection,
      link,
    });
    const blinks = active && options.cursor !== "none" && next.cursor?.blinking === true;

    if (blinks !== (blinkTimer !== undefined)) {
      if (blinks) startBlink();
      else stopBlink();
    }

    clearTimeout(heldTimer);
    heldTimer = next.held ? setTimeout(() => draw(false), 1050) : undefined;
    options.painted(next.cursor);
  };

  const render = (): void => {
    cancelAnimationFrame(tick);
    tick = 0;
    applyRestyle();

    if (!shown) return;
    applyLayout();

    if (repaint !== "none") paint();
  };

  const schedule = (): void => {
    if (tick === 0) tick = requestAnimationFrame(render);
  };

  const draw = (full: boolean): void => {
    repaint = full || repaint === "full" ? "full" : "changed";

    if (shown) schedule();
  };

  const requestRestyle = (next: Exclude<Restyle, "none">): void => {
    restyle = restyle === "metrics" ? "metrics" : next;
    schedule();
  };

  const fitNow = (): void => {
    layoutDirty = true;
    render();
  };

  const resize = new ResizeObserver(fitNow);
  resize.observe(element);

  const restyleObserver = new MutationObserver(() => requestRestyle("appearance"));

  restyleObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["style", "class", "data-display-mode"],
  });
  let resolution = window.matchMedia(`(resolution: ${String(ratio)}dppx)`);

  const resolutionChanged = (): void => {
    resolution.removeEventListener("change", resolutionChanged);
    resolution = window.matchMedia(`(resolution: ${String(window.devicePixelRatio)}dppx)`);
    resolution.addEventListener("change", resolutionChanged);
    requestRestyle("metrics");
  };

  resolution.addEventListener("change", resolutionChanged);

  const fontsLoaded = (): void => requestRestyle("metrics");

  document.fonts.addEventListener("loadingdone", fontsLoaded);

  return {
    terminal,
    canvas,
    cell,
    draw,
    fit: fitNow,
    fitted: () => fitted,
    resize: resizeGrid,
    show() {
      shown = true;
      layoutDirty = true;
      render();
    },
    hide() {
      shown = false;
      focused = false;
      cancelAnimationFrame(tick);
      tick = 0;
      clearTimeout(heldTimer);
      stopBlink();
      renderer.release();
    },
    focus(value) {
      focused = value;
      draw(false);
    },
    showLink(next) {
      if (sameLink(next, link)) return;
      link = next;
      draw(false);
    },
    restartBlink() {
      if (blinkTimer !== undefined) startBlink();
      draw(false);
    },
    async restore(snapshot) {
      const next =
        snapshot.length === 0
          ? await createTerminal(engine, { ...settings(), cols: grid.cols, rows: grid.rows })
          : await restoreTerminal(engine, snapshot, settings());
      const previous = current;
      current = next;
      previous.dispose();
      grid = { cols: next.cols, rows: next.rows, cell: cell() };
      next.resize(grid.cols, grid.rows, grid.cell);
      draw(true);
    },
    dispose() {
      cancelAnimationFrame(tick);
      clearTimeout(heldTimer);
      stopBlink();
      resize.disconnect();
      restyleObserver.disconnect();
      resolution.removeEventListener("change", resolutionChanged);
      document.fonts.removeEventListener("loadingdone", fontsLoaded);
      shown = false;
      current.dispose();
      canvas.remove();
    },
  };
}

function sameLink(first: TerminalLink | null, second: TerminalLink | null): boolean {
  if (first === second) return true;

  if (first === null || second === null) return false;

  return (
    first.url === second.url &&
    first.start.row === second.start.row &&
    first.start.column === second.start.column &&
    first.end.row === second.end.row &&
    first.end.column === second.end.column
  );
}

function sameGrid(first: GridSize, second: GridSize): boolean {
  return (
    first.cols === second.cols &&
    first.rows === second.rows &&
    first.cell.width === second.cell.width &&
    first.cell.height === second.cell.height
  );
}

function followCurrent(current: () => Terminal): Terminal {
  return {
    get cols() {
      return current().cols;
    },
    get rows() {
      return current().rows;
    },
    get screen() {
      return current().screen;
    },
    write: (bytes) => current().write(bytes),
    resize: (cols, rows, cell) => current().resize(cols, rows, cell),
    reset: () => current().reset(),
    setPalette: (palette) => current().setPalette(palette),
    setScrollback: (lines) => current().setScrollback(lines),
    setCursor: (cursor) => current().setCursor(cursor),
    colorSchemeChanged: (scheme) => current().colorSchemeChanged(scheme),
    frame: (full) => current().frame(full),
    scrollbar: () => current().scrollbar(),
    scroll: (delta) => current().scroll(delta),
    scrollToBottom: () => current().scrollToBottom(),
    key: (input) => current().key(input),
    mouseTracking: () => current().mouseTracking(),
    alternateScroll: () => current().alternateScroll(),
    mouse: (input) => current().mouse(input),
    focus: (focused) => current().focus(focused),
    paste: (text) => current().paste(text),
    select: (input) => current().select(input),
    clearSelection: () => current().clearSelection(),
    hasSelection: () => current().hasSelection(),
    selectionText: () => current().selectionText(),
    selectionTop: () => current().selectionTop(),
    hyperlink: (col, row) => current().hyperlink(col, row),
    markCursorLine: () => current().markCursorLine(),
    dispose: () => current().dispose(),
  };
}
