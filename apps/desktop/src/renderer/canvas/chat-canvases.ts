import type { Connection } from "@nyte-ai/sdk/connect";
import type { FeedState } from "@nyte-ai/sdk/react";
import type { CanvasCanvases, IdChat } from "@nyte-ai/sdk/server";
import { canvasesByCall, draftsByCall, islandsByKey } from "./canvas-context.ts";
import type { ChatCanvases } from "./canvas-context.ts";
import { readCanvas, saveCanvas } from "./canvas-states.ts";

export function chatCanvases(
  connection: Connection,
  chat: IdChat,
  feed: FeedState<CanvasCanvases>,
  pin: ChatCanvases["pin"],
): ChatCanvases {
  const shown = feed.status === "ready" ? feed.data : undefined;

  return {
    chat,
    byCall: canvasesByCall(shown?.canvases),
    drafts: draftsByCall(shown?.drafts),
    islands: islandsByKey(shown?.islands),
    read: (canvas, version) => readCanvas(connection, { chat, canvas, version }),
    save: (canvas, version, changes) => saveCanvas(connection, { chat, canvas, version }, changes),
    report: (canvas, version, drew) =>
      void connection
        .call("canvas.report", { chat, canvas, version, ...drew })
        .catch(() => undefined),
    pin,
  };
}
