import type { Terminal } from "./vt/index.ts";

const QUIET_MS = 30_000;

interface Asleep {
  readonly packed: Promise<Uint8Array>;
  readonly rowsBelow: number;
}

interface RestingTerminalOptions {
  readonly shown: () => boolean;
  readonly restore: (snapshot: Uint8Array) => Promise<Terminal>;
  readonly woken: () => void;
}

export interface RestingTerminal {
  readonly terminal: Terminal;
  asleep(): boolean;
  wake(): Promise<void> | undefined;
  used(): void;
  replace(open: () => Promise<Terminal>): Promise<Terminal | undefined>;
  dispose(): void;
}

async function through(
  bytes: Uint8Array<ArrayBuffer>,
  transform: CompressionStream | DecompressionStream,
): Promise<Uint8Array<ArrayBuffer>> {
  const { body } = new Response(bytes);

  return new Uint8Array(await new Response(body?.pipeThrough(transform)).arrayBuffer());
}

export function restTerminal(
  opened: Terminal,
  { shown, restore, woken }: RestingTerminalOptions,
): RestingTerminal {
  let current: Terminal | undefined = opened;
  let sleeping: Asleep | undefined;
  let waking: Promise<void> | undefined;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let usedAt = 0;
  let disposed = false;

  const awake = (): Terminal => {
    if (current === undefined) throw new Error("terminal is asleep");

    return current;
  };

  const sleep = (terminal: Terminal): void => {
    if (terminal.hasSelection()) return;
    const snapshot = terminal.snapshot();

    if (snapshot === null) return;
    const { total, offset, length } = terminal.scrollbar();
    const packed = through(snapshot, new CompressionStream("deflate-raw"));

    sleeping = { packed, rowsBelow: total - offset - length };
    current = undefined;
    terminal.dispose();
  };

  const settle = (): void => {
    quiet = undefined;

    if (shown() || disposed || current === undefined) return;
    const left = usedAt + QUIET_MS - performance.now();

    if (left > 0) quiet = setTimeout(settle, left);
    else sleep(current);
  };

  const used = (): void => {
    usedAt = performance.now();
    quiet ??= setTimeout(settle, QUIET_MS);
  };

  const rouse = async ({ packed, rowsBelow }: Asleep): Promise<void> => {
    const next = await restore(
      await through(new Uint8Array(await packed), new DecompressionStream("deflate-raw")),
    );

    if (disposed) {
      next.dispose();

      return;
    }

    current = next;
    sleeping = undefined;
    if (rowsBelow > 0) next.scroll(-rowsBelow);
    woken();
    used();
  };

  const wake = (): Promise<void> | undefined => {
    if (sleeping === undefined) return undefined;

    return (waking ??= rouse(sleeping).finally(() => {
      waking = undefined;
    }));
  };

  used();

  return {
    terminal: followCurrent(awake),
    asleep: () => sleeping !== undefined,
    wake,
    used,
    async replace(open) {
      await waking?.catch(() => undefined);
      const next = await open();

      if (disposed) {
        next.dispose();

        return undefined;
      }

      const previous = current;
      current = next;
      sleeping = undefined;
      previous?.dispose();
      used();

      return next;
    },
    dispose() {
      disposed = true;
      clearTimeout(quiet);
      sleeping = undefined;
      current?.dispose();
    },
  };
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
    backfill: (bytes) => current().backfill(bytes),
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
    snapshot: () => current().snapshot(),
    dispose: () => current().dispose(),
  };
}
