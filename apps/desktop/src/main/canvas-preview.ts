import { BrowserWindow, ipcMain } from "electron";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { CANVAS_PREVIEW_CHANNELS, CANVAS_PREVIEW_QUERY } from "../shared/canvas-preview.ts";
import type { CanvasHostContext, CanvasHostInfo, CanvasModule } from "@nyte-ai/canvas/protocol";
import type { CanvasPreviewReport } from "../shared/canvas-preview.ts";
import { runCanvasPreview } from "./canvas-preview-run.ts";
import { ignoreUntrusted, refuseUntrusted } from "./trusted-sender.ts";
import { errorMessage } from "../shared/error-message.ts";

const VIEWPORT_LIMIT = 4096;

const CAPTURE_ATTEMPTS = 3;

const PREVIEW_TIMEOUT_MS = 45_000;

const Request = Type.Object({
  id: Type.String({ minLength: 1, maxLength: 100 }),
  module: Type.Unsafe<CanvasModule>(
    Type.Object({ runtime: Type.Integer(), code: Type.String(), title: Type.String() }),
  ),
  hostInfo: Type.Unsafe<CanvasHostInfo>(
    Type.Object({ name: Type.String(), version: Type.String() }),
  ),
  hostContext: Type.Unsafe<CanvasHostContext>(
    Type.Object({ theme: Type.Union([Type.Literal("light"), Type.Literal("dark")]) }),
  ),
});

const previewWindows = new WeakSet<BrowserWindow>();

/** The app's windows without those drawing a canvas out of sight, which nothing should show, focus or count. */
export function withoutPreviews(windows: readonly BrowserWindow[]): BrowserWindow[] {
  return windows.filter((window) => !previewWindows.has(window));
}

function previewWindow(): BrowserWindow {
  const window = new BrowserWindow({
    show: false,
    width: 808,
    height: 900,
    useContentSize: true,
    webPreferences: {
      offscreen: { deviceScaleFactor: 1 },
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  previewWindows.add(window);
  window.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.setFrameRate(60);

  return window;
}

function painted(window: BrowserWindow): Promise<void> {
  return new Promise((resolve) => {
    let frames = 0;

    const paint = (): void => {
      frames += 1;

      if (frames < 2) {
        window.webContents.invalidate();

        return;
      }

      window.webContents.off("paint", paint);
      resolve();
    };

    window.webContents.on("paint", paint);
    window.webContents.invalidate();
  });
}

async function capture(window: BrowserWindow): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt += 1) {
    await painted(window);

    try {
      return new Uint8Array((await window.webContents.capturePage()).toPNG());
    } catch (error) {
      if (
        attempt === CAPTURE_ATTEMPTS ||
        !(error instanceof Error) ||
        error.message !== "UnknownVizError"
      ) {
        throw error;
      }
    }
  }
}

function canvasFrame(contents: WebContents) {
  const frame = contents.mainFrame.frames[0];

  if (frame === undefined) throw new Error("The preview's canvas frame is gone.");

  return frame;
}

function previewUrl(page: string): string {
  const url = new URL(page);
  url.search = `?${CANVAS_PREVIEW_QUERY}`;
  url.hash = "";

  return url.href;
}

async function previewOffscreen(
  page: string,
  request: Parameters<typeof runCanvasPreview>[1],
  signal: AbortSignal,
): Promise<CanvasPreviewReport> {
  signal.throwIfAborted();
  const window = previewWindow();
  const contents = window.webContents;
  const stopped = Promise.withResolvers<never>();
  const stop = (): void => stopped.reject(new Error("The preview was stopped."));
  signal.addEventListener("abort", stop, { once: true });
  contents.once("render-process-gone", () =>
    stopped.reject(new Error("The preview's renderer stopped.")),
  );
  const deadline = setTimeout(
    () =>
      stopped.reject(
        new Error(`The preview took longer than ${String(PREVIEW_TIMEOUT_MS / 1000)} seconds.`),
      ),
    PREVIEW_TIMEOUT_MS,
  );

  try {
    const run = async (): Promise<CanvasPreviewReport> => {
      await window.loadURL(previewUrl(page));
      contents.on("will-navigate", (event) => event.preventDefault());

      return await runCanvasPreview(
        {
          evaluate: (expression) => contents.executeJavaScript(expression),
          evaluateInCanvas: (expression) => canvasFrame(contents).executeJavaScript(expression),
          resize: async (width, height) => {
            if (
              !Number.isInteger(width) ||
              !Number.isInteger(height) ||
              width < 1 ||
              height < 1 ||
              width > VIEWPORT_LIMIT ||
              height > VIEWPORT_LIMIT
            ) {
              throw new Error("The preview asked for a viewport out of range.");
            }
            window.setContentSize(width, height);
            await painted(window);
          },
          capture: () => capture(window),
        },
        request,
      );
    };

    return await Promise.race([run(), stopped.promise]);
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", stop);
    window.destroy();
  }
}

/**
 * Answers the app windows' `canvas.preview` calls. An offscreen window loads the asking window's
 * page in preview mode and renders the canvas there. A new request with the same ID, a cancel
 * message, or the asking window closing stops a run. Calls from anywhere but an app window's main
 * frame are refused. Returns a function that removes the IPC handlers and stops every run.
 */
export function registerCanvasPreview(): () => void {
  const running = new Map<string, AbortController>();

  ipcMain.handle(
    CANVAS_PREVIEW_CHANNELS.preview,
    refuseUntrusted(
      async (event: IpcMainInvokeEvent, raw: unknown): Promise<CanvasPreviewReport> => {
        if (!Value.Check(Request, raw)) {
          throw new Error("The canvas preview request is unreadable.");
        }
        const { id, ...request } = raw;
        const stop = new AbortController();
        const asker = event.sender;
        const askerGone = (): void => stop.abort();
        running.get(id)?.abort();
        running.set(id, stop);
        asker.once("destroyed", askerGone);

        try {
          return await previewOffscreen(asker.getURL(), request, stop.signal);
        } catch (error) {
          throw new Error(
            `The preview window could not render the canvas: ${errorMessage(error)}`,
            {
              cause: error,
            },
          );
        } finally {
          asker.off("destroyed", askerGone);
          if (running.get(id) === stop) running.delete(id);
        }
      },
    ),
  );

  const cancel = ignoreUntrusted((_event: Electron.IpcMainEvent, id: unknown): void => {
    if (typeof id === "string") running.get(id)?.abort();
  });

  ipcMain.on(CANVAS_PREVIEW_CHANNELS.cancel, cancel);

  return () => {
    ipcMain.removeHandler(CANVAS_PREVIEW_CHANNELS.preview);
    ipcMain.off(CANVAS_PREVIEW_CHANNELS.cancel, cancel);

    for (const stop of running.values()) stop.abort();
  };
}
