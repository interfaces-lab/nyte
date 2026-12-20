import { useQuery } from "@tanstack/react-query";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { CanvasDrawn, CanvasView } from "@nyte-ai/sdk/server";

/** A chat's canvases as a card reads them: the chat, and how to read a version's compiled code. */
export interface ChatCanvases {
  readonly chat: string;
  readonly read: (canvas: string, version: number) => Promise<CanvasDrawn>;
}

export function chatCanvases(connection: Pick<Connection, "call">, chat: string): ChatCanvases {
  return {
    chat,
    read: (canvas, version) => connection.call("canvas.read", { chat, canvas, version }),
  };
}

export type DrawnRead =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "drawn"; readonly drawn: CanvasDrawn };

/**
 * The code of a version of a canvas, read once per version: a version's code doesn't change. A
 * view that moves to another version of the same canvas keeps showing the one before until the
 * next is read.
 */
export function useDrawnCanvas(
  canvases: ChatCanvases,
  view: Pick<CanvasView, "canvas" | "version"> | undefined,
): DrawnRead {
  const canvas = view?.canvas;
  const version = view?.version;
  const query = useQuery({
    queryKey: ["canvas", canvases.chat, canvas, version],
    queryFn: () => canvases.read(canvas ?? "", version ?? 0),
    enabled: view !== undefined,
    placeholderData: (previous, previousQuery) => {
      const sameCanvas = previousQuery !== undefined && previousQuery.queryKey[2] === canvas;

      return sameCanvas ? previous : undefined;
    },
    staleTime: Number.POSITIVE_INFINITY,
  });

  if (query.data !== undefined) return { kind: "drawn", drawn: query.data };

  return query.isError ? { kind: "failed" } : { kind: "loading" };
}
