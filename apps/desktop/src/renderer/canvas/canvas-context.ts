import type { CanvasState } from "@nyte-ai/canvas/protocol";
import type {
  CanvasDraftView,
  CanvasDrawn,
  CanvasIslandView,
  CanvasView,
} from "@nyte-ai/sdk/server";
import { cachedIndex, islandDraftKey } from "@nyte-ai/sdk/view";
import type { TurnView } from "@nyte-ai/sdk/view";
import { createContext } from "react";

export interface ChatCanvases {
  readonly chat: string;
  readonly byCall: ReadonlyMap<string, CanvasView>;
  readonly drafts?: ReadonlyMap<string, CanvasDraftView>;
  readonly read: (canvas: string, version: number) => Promise<CanvasDrawn>;
  readonly pin?: (view: CanvasView) => void;
  readonly save: CanvasSave;
  readonly islands?: ReadonlyMap<string, CanvasIslandView>;
  readonly report?: (
    canvas: string,
    version: number,
    drew: { readonly height?: number; readonly error?: string },
  ) => void;
}

export const ChatCanvasesContext = createContext<ChatCanvases | undefined>(undefined);

export type CanvasSave = (canvas: string, version: number, changes: CanvasState) => void;

export const draftsByCall = cachedIndex((draft: CanvasDraftView) => draft.call);

export const canvasesByCall = cachedIndex((view: CanvasView) => view.call);

export const islandsByKey = cachedIndex<CanvasIslandView>(islandDraftKey);

/** Every canvas version on the path shown, as `canvas@version` with spaces between, so it is equal while they are. */
export const ShownCanvasesContext = createContext("");

export function shownCanvases(turns: readonly Pick<TurnView, "parts">[]): string {
  return turns
    .flatMap(({ parts }) =>
      parts.flatMap((part) =>
        part.kind === "canvas" && part.canvas !== undefined
          ? [`${part.canvas.canvas}@${String(part.canvas.version)}`]
          : [],
      ),
    )
    .join(" ");
}

export function newestShown(shown: string, canvas: string | undefined): number | undefined {
  const versions = shown
    .split(" ")
    .flatMap((entry) =>
      canvas !== undefined && entry.startsWith(`${canvas}@`)
        ? [Number(entry.slice(canvas.length + 1))]
        : [],
    );

  return versions.length === 0 ? undefined : Math.max(...versions);
}
