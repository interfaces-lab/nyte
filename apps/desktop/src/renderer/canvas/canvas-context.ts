import type { CanvasState } from "@nyte-ai/canvas/protocol";
import type {
  CanvasDraftView,
  CanvasDrawn,
  CanvasIslandView,
  CanvasView,
} from "@nyte-ai/sdk/server";
import { cachedIndex, islandDraftKey } from "@nyte-ai/sdk/view";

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
  /** The `ui` islands of the replies streaming now, by {@linkcode islandDraftKey}. */
  readonly islands?: ReadonlyMap<string, CanvasIslandView>;
  /** Records the height a version drew at, or what failed as it drew. */
  readonly report?: (
    canvas: string,
    version: number,
    drew: { readonly height?: number; readonly error?: string },
  ) => void;
}

export type CanvasSave = (canvas: string, version: number, state: CanvasState) => void;

/** The drafts by call, the same map for the same list, so the transcript rebuilds only when they change. */
export const draftsByCall = cachedIndex((draft: CanvasDraftView) => draft.call);

export function canvasesByCall(canvases: readonly CanvasView[]): ReadonlyMap<string, CanvasView> {
  return new Map(canvases.map((view) => [view.call, view]));
}

/** The islands by {@linkcode islandDraftKey}, the same map for the same list. */
export const islandsByKey = cachedIndex<CanvasIslandView>(islandDraftKey);
