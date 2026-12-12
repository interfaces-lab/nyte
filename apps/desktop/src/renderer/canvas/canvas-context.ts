import type { CanvasDrawn, CanvasView } from "@nyte-ai/sdk/server";

/**
 * NEW GLUE, standing in for the old app's canvas parts: the chat's canvases by the tool call that
 * first drew each, where the transcript shows it, and how a row reads one's compiled code.
 */
export interface ChatCanvases {
  readonly chat: string;
  readonly byCall: ReadonlyMap<string, CanvasView>;
  readonly read: (canvas: string) => Promise<CanvasDrawn>;
}

export function canvasesByCall(canvases: readonly CanvasView[]): ReadonlyMap<string, CanvasView> {
  return new Map(canvases.map((view) => [view.call, view]));
}
