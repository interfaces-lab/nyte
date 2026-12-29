import type {
  BrowserWindow,
  Dialog,
  RenderProcessGoneDetails,
  WebContentsDidStartNavigationEventParams,
} from "electron";

const RELOAD_DELAY_MS = 500;

const RELOADS_PER_SPAN = 3;

const SPAN_MS = 60_000;

const RECOVERABLE: ReadonlySet<string> = new Set(["crashed", "oom", "killed", "abnormal-exit"]);

/** Retries a crashed renderer up to three times a minute until navigation or window close cancels the pending retry. */
export function recoverWindow(
  window: BrowserWindow,
  dialog: Pick<Dialog, "showMessageBox">,
  gone: () => void,
): () => void {
  // WARNING: a closed window throws on `webContents`, and the caller stops watching on "closed".
  const contents = window.webContents;
  const reloads: number[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let notice: AbortController | undefined;

  const cancel = (): void => {
    clearTimeout(timer);
    timer = undefined;
    notice?.abort();
    notice = undefined;
  };

  const navigating = ({
    isMainFrame,
    isSameDocument,
  }: WebContentsDidStartNavigationEventParams): void => {
    if (isMainFrame && !isSameDocument) cancel();
  };

  const crashed = (_event: unknown, { reason, exitCode }: RenderProcessGoneDetails): void => {
    if (reason !== "clean-exit") {
      console.error("Renderer exited", { window: window.id, reason, exitCode });
    }
    gone();
    if (!RECOVERABLE.has(reason) || timer !== undefined) return;

    const oldest = reloads.at(-RELOADS_PER_SPAN);
    const delay =
      oldest === undefined
        ? RELOAD_DELAY_MS
        : Math.max(RELOAD_DELAY_MS, oldest + SPAN_MS - Date.now());

    timer = setTimeout(() => {
      cancel();
      if (window.isDestroyed()) return;
      if (reloads.length === RELOADS_PER_SPAN) reloads.shift();
      reloads.push(Date.now());
      contents.reload();
    }, delay);

    if (delay > RELOAD_DELAY_MS && window.isVisible()) {
      notice = new AbortController();
      void offerReload(window, dialog, notice.signal).catch((cause: unknown) =>
        console.error("Couldn't show reload options", cause),
      );
    }
  };

  contents.on("render-process-gone", crashed);
  contents.on("did-start-navigation", navigating);

  return () => {
    cancel();
    contents.off("did-start-navigation", navigating);
    contents.off("render-process-gone", crashed);
  };
}

async function offerReload(
  window: BrowserWindow,
  dialog: Pick<Dialog, "showMessageBox">,
  signal: AbortSignal,
): Promise<void> {
  const { response } = await dialog.showMessageBox(window, {
    type: "warning",
    message: "This window crashed several times",
    detail: "Nyte will retry automatically within a minute.",
    buttons: ["Reload Now", "Wait"],
    defaultId: 1,
    cancelId: 1,
    signal,
  });

  if (response === 0 && !signal.aborted) window.webContents.reload();
}
