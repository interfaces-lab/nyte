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

/** What {@link recoverRenderer} calls when a window's renderer goes away. */
export interface RendererRecovery {
  /**
   * Called each time the renderer goes away, whatever the reason. Anything that counted the page
   * as ready to receive messages must stop doing so.
   */
  readonly gone: () => void;
  /** Loads the window's page again. */
  readonly reload: () => void;
}

/**
 * Loads a window's page again half a second after its renderer crashes, runs out of memory or is
 * killed. A renderer that keeps crashing reloads at most three times a minute. Past that, the next
 * reload waits until the oldest one is a minute old, so a crash loop slows down but the window
 * never stays blank. Adapted from T3 Code's `DesktopWindow.ts`. Returns a function that stops
 * watching. Call it when the window closes.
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

  // WARNING: a closed window throws on `webContents`, and the caller stops watching on "closed".
  const contents = window.webContents;

  contents.on("render-process-gone", crashed);

  return () => {
    clearTimeout(timer);
    timer = undefined;
    contents.off("render-process-gone", crashed);
  };
}
