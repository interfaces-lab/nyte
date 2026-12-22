import type { CanvasState } from "@nyte-ai/canvas/protocol";
import type {
  CanvasDraftView,
  CanvasDrawn,
  CanvasIslandView,
  CanvasView,
} from "@nyte-ai/sdk/server";
import { cachedIndex, islandDraftKey } from "@nyte-ai/sdk/view";
import { createContext } from "react";

export interface ChatCanvases {
  readonly chat: string;
  readonly byCall: ReadonlyMap<string, CanvasView>;
  readonly drafts?: ReadonlyMap<string, CanvasDraftView>;
  readonly read: (canvas: string, version: number) => Promise<CanvasDrawn>;
  readonly pin?: (canvas: string, version: number) => void;
  readonly save: CanvasSave;
  readonly islands?: ReadonlyMap<string, CanvasIslandView>;
  readonly report?: (
    canvas: string,
    version: number,
    drew: { readonly height?: number; readonly error?: string },
  ) => void;
}

export const ChatCanvasesContext = createContext<ChatCanvases | undefined>(undefined);

export type CanvasSave = (canvas: string, version: number, state: CanvasState) => void;

export const draftsByCall = cachedIndex((draft: CanvasDraftView) => draft.call);

export const canvasesByCall = cachedIndex((view: CanvasView) => view.call);

export const islandsByKey = cachedIndex<CanvasIslandView>(islandDraftKey);
