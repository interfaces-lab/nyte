const RELOAD_DELAY_MS = 500;

const RELOADS_PER_SPAN = 3;

const SPAN_MS = 60_000;

const RECOVERABLE: ReadonlySet<string> = new Set(["crashed", "oom", "killed", "abnormal-exit"]);

/** The part of a `BrowserWindow` `recoverRenderer` watches. */
export interface RecoverableWindow {
  isDestroyed(): boolean;
  readonly webContents: {
    on(
      event: "render-process-gone",
      listener: (event: unknown, details: { readonly reason: string }) => void,
    ): unknown;
    off(
      event: "render-process-gone",
      listener: (event: unknown, details: { readonly reason: string }) => void,
    ): unknown;
  };
}

export interface RendererRecovery {
  /** The page is gone: whatever counted it ready, to send it things, stops. Called for every reason. */
  readonly gone: () => void;
  /** Loads the window's page again. */
  readonly reload: () => void;
}

/**
 * Loads a window's page again when its renderer crashes, after `RELOAD_DELAY_MS`. A renderer that
 * keeps crashing loads at most `RELOADS_PER_SPAN` times in `SPAN_MS`: past that it waits for the
 * oldest reload to leave the span, so a crash loop slows down but the window never stays blank.
 * Adapted from T3 Code's `DesktopWindow.ts`. Answers a function that stops watching.
 */
export function recoverRenderer(window: RecoverableWindow, recovery: RendererRecovery): () => void {
  let reloads: number[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const crashed = (_event: unknown, { reason }: { readonly reason: string }): void => {
    recovery.gone();
    if (!RECOVERABLE.has(reason) || window.isDestroyed() || timer !== undefined) return;
    const now = Date.now();

    reloads = reloads.filter((at) => now - at < SPAN_MS);
    const oldest = reloads.length >= RELOADS_PER_SPAN ? reloads.at(-RELOADS_PER_SPAN) : undefined;
    const delay =
      oldest === undefined ? RELOAD_DELAY_MS : Math.max(RELOAD_DELAY_MS, oldest + SPAN_MS - now);

    reloads.push(now + delay);
    timer = setTimeout(() => {
      timer = undefined;
      if (!window.isDestroyed()) recovery.reload();
    }, delay);
  };

  window.webContents.on("render-process-gone", crashed);

  return () => {
    clearTimeout(timer);
    timer = undefined;
    window.webContents.off("render-process-gone", crashed);
  };
}
