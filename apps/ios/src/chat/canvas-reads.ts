import { useQuery } from "@tanstack/react-query";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { CanvasDrawn, CanvasView } from "@nyte-ai/sdk/server";

/** A chat's canvases as a card reads them: the chat, and how to read one's compiled code. */
export interface ChatCanvases {
  readonly chat: string;
  readonly read: (canvas: string) => Promise<CanvasDrawn>;
}

export function chatCanvases(connection: Pick<Connection, "call">, chat: string): ChatCanvases {
  return { chat, read: (canvas) => connection.call("canvas.read", { chat, canvas }) };
}

export type DrawnRead =
  | { readonly kind: "loading" }
  | { readonly kind: "failed" }
  | { readonly kind: "drawn"; readonly drawn: CanvasDrawn };

/**
 * The code a canvas drew at its revision, read once per revision. A canvas drawn again keeps
 * showing its last revision until the next one is read.
 */
export function useDrawnCanvas(
  canvases: ChatCanvases,
  view: Pick<CanvasView, "canvas" | "revision"> | undefined,
): DrawnRead {
  const canvas = view?.canvas;
  const query = useQuery({
    queryKey: ["canvas", canvases.chat, canvas, view?.revision],
    queryFn: () => canvases.read(canvas ?? ""),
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
