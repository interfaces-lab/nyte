import { useQuery, useQueryClient } from "@tanstack/react-query";
import { readState } from "@nyte-ai/canvas/protocol";
import type { CanvasModule, CanvasState } from "@nyte-ai/canvas/protocol";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { CanvasDrawn, CanvasView } from "@nyte-ai/sdk/server";

/** A chat's canvases as a card reads them: the chat, and how to read a version's compiled code. */
export interface ChatCanvases {
  readonly chat: string;
  readonly read: (canvas: string, version: number) => Promise<CanvasDrawn>;
  readonly save: (canvas: string, version: number, state: CanvasState) => Promise<unknown>;
  /** Records the height a version drew at, or what failed as it drew. */
  readonly report: (
    canvas: string,
    version: number,
    drew: { readonly height?: number; readonly error?: string },
  ) => Promise<unknown>;
}

export function chatCanvases(connection: Pick<Connection, "call">, chat: string): ChatCanvases {
  return {
    chat,
    read: (canvas, version) => connection.call("canvas.read", { chat, canvas, version }),
    save: (canvas, version, state) =>
      connection.call("canvas.state", { chat, canvas, version, state }),
    report: (canvas, version, drew) =>
      connection.call("canvas.report", { chat, canvas, version, ...drew }),
  };
}

/** A version read for the shell: its module, with the state it was saved with. */
export function drawnModule(drawn: CanvasDrawn): CanvasModule & Pick<CanvasDrawn, "height"> {
  const state = readState(drawn.state);

  return {
    runtime: drawn.runtime,
    code: drawn.code,
    title: drawn.title,
    height: drawn.height,
    ...(state === undefined ? {} : { state }),
  };
}

/**
 * Saves what the owner set in a version, and keeps it in the version's read, so a web view drawn
 * again from that read, as the card is after full screen closes, starts from it.
 */
export function useSaveCanvasState(
  canvases: ChatCanvases,
  drawn: Pick<CanvasDrawn, "canvas" | "version"> | undefined,
): (state: CanvasState) => void {
  const client = useQueryClient();

  return (state) => {
    if (drawn === undefined) return;
    client.setQueryData<CanvasDrawn>(
      ["canvas", canvases.chat, drawn.canvas, drawn.version],
      (held) => (held === undefined ? held : { ...held, state }),
    );
    void canvases.save(drawn.canvas, drawn.version, state).catch(() => undefined);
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
