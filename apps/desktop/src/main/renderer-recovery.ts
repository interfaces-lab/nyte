const RELOAD_DELAY_MS = 500;

const RELOADS_PER_SPAN = 3;

const SPAN_MS = 60_000;

const RECOVERABLE: ReadonlySet<string> = new Set(["crashed", "oom", "killed", "abnormal-exit"]);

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
  readonly gone: () => void;
  readonly reload: () => void;
}

/** Reloads a window whose renderer crashed after half a second, at most three times a minute, until the returned function stops it. */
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
