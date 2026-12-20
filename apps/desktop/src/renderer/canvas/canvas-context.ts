import type { CanvasState } from "@nyte-ai/canvas/protocol";
import type { CanvasDraftView, CanvasDrawn, CanvasView } from "@nyte-ai/sdk/server";

/**
 * NEW GLUE, standing in for the old app's canvas parts: the versions of the chat's canvases by the
 * tool call that drew each, where the transcript shows it, and how a row reads a version's
 * compiled code.
 */
export interface ChatCanvases {
  readonly chat: string;
  readonly byCall: ReadonlyMap<string, CanvasView>;
  /** The canvases streaming in at calls that haven't finished, by call. */
  readonly drafts?: ReadonlyMap<string, CanvasDraftView>;
  readonly read: (canvas: string, version: number) => Promise<CanvasDrawn>;
  /** Pins a version in a Canvas tab of the chat folder's workbench; absent without one. */
  readonly pin?: (canvas: string, version: number) => void;
  /** Saves what the owner set in a version, which the next version starts from. */
  readonly save: CanvasSave;
}

export type CanvasSave = (canvas: string, version: number, state: CanvasState) => void;

const NO_DRAFTS: ReadonlyMap<string, CanvasDraftView> = new Map();

const draftMaps = new WeakMap<readonly CanvasDraftView[], ReadonlyMap<string, CanvasDraftView>>();

/** The drafts by call, the same map for the same list, so the transcript rebuilds only when they change. */
export function draftsByCall(
  drafts: readonly CanvasDraftView[] | undefined,
): ReadonlyMap<string, CanvasDraftView> {
  if (drafts === undefined || drafts.length === 0) return NO_DRAFTS;
  let byCall = draftMaps.get(drafts);

  if (byCall === undefined) {
    byCall = new Map(drafts.map((draft) => [draft.call, draft]));
    draftMaps.set(drafts, byCall);
  }

  return byCall;
}

export function canvasesByCall(canvases: readonly CanvasView[]): ReadonlyMap<string, CanvasView> {
  return new Map(canvases.map((view) => [view.call, view]));
}
