import type { CanvasHostContext, CanvasHostInfo, CanvasModule } from "@nyte-ai/canvas/protocol";

export const CANVAS_PREVIEW_CHANNELS = {
  preview: "nyte:canvas-preview",
  cancel: "nyte:canvas-preview-cancel",
} as const;

/** The global the preview page sets up, which main drives with `executeJavaScript`. */
export const CANVAS_PREVIEW_DRIVER = "__nyteCanvasPreview";

/** The query that loads the window's page as the preview page instead of the app. */
export const CANVAS_PREVIEW_QUERY = "canvas-preview";

export interface CanvasPreviewRequest {
  readonly id: string;
  readonly module: CanvasModule;
  readonly hostInfo: CanvasHostInfo;
  readonly hostContext: CanvasHostContext;
}

export interface CanvasPreviewFinding {
  readonly rule: string;
  readonly component: string;
  readonly at: string | null;
  readonly measured: number;
  readonly floor: number;
  readonly message: string;
  readonly fix: string;
  readonly widths: readonly number[];
}

export interface CanvasPreviewReport {
  readonly png: Uint8Array;
  readonly heights: { readonly chat: number; readonly phone: number };
  readonly errors: readonly { readonly phase: "load" | "render"; readonly message: string }[];
  readonly console: readonly { readonly level: string; readonly text: string }[];
  readonly findings: readonly CanvasPreviewFinding[];
}

/** What the window's page asks of main: draw a canvas out of sight and capture it. */
export interface CanvasPreviewBridge {
  preview(request: CanvasPreviewRequest): Promise<CanvasPreviewReport>;
  cancel(id: string): void;
}
