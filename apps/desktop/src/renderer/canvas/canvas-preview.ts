import type { CanvasClientPreviewParams, CanvasClientPreviewResult } from "@nyte-ai/sdk/server";
import type { CanvasPreviewBridge } from "../../shared/canvas-preview.ts";
import { currentCanvasTheme, hostContext, hostInfo } from "./canvas-theme.ts";

declare global {
  interface Window {
    nyteCanvasPreview?: CanvasPreviewBridge;
  }
}

const CHUNK = 32_768;

function base64(bytes: Uint8Array): string {
  let binary = "";

  for (let at = 0; at < bytes.length; at += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  }

  return btoa(binary);
}

/**
 * NEW GLUE, the desktop's half of the server's `canvas.preview` callback, the old host's
 * `canvas_preview`: main draws the canvas in an offscreen window and captures it, in the theme
 * the agent asked for or the one this window shows.
 */
export async function previewCanvas(
  params: CanvasClientPreviewParams,
  signal: AbortSignal,
): Promise<CanvasClientPreviewResult> {
  const bridge = window.nyteCanvasPreview;

  if (bridge === undefined) {
    throw new Error("This window can't capture a canvas; the Nyte app can.");
  }
  const shown = currentCanvasTheme();
  const theme =
    params.theme === undefined || params.theme === shown.theme
      ? shown
      : {
          theme: params.theme === "dark" ? ("dark" as const) : ("light" as const),
          styles: { variables: {} },
        };
  const id = crypto.randomUUID();
  const cancel = (): void => bridge.cancel(id);
  signal.addEventListener("abort", cancel, { once: true });

  try {
    const report = await bridge.preview({
      id,
      module: { runtime: params.runtime, code: params.code, title: "Preview" },
      hostInfo: hostInfo(),
      hostContext: hostContext(theme),
    });

    return {
      image: base64(report.png),
      heights: report.heights,
      ...(report.errors.length === 0 ? {} : { errors: [...report.errors] }),
      ...(report.console.length === 0 ? {} : { console: [...report.console] }),
      ...(report.findings.length === 0
        ? {}
        : {
            findings: report.findings.map(({ at, widths, ...finding }) => ({
              ...finding,
              ...(at === null ? {} : { at }),
              widths: [...widths],
            })),
          }),
    };
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
