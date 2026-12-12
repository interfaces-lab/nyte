import { open, webSocketDial } from "@nyte-ai/sdk/connect";
import type { Connection } from "@nyte-ai/sdk/connect";
import { drawCanvasOutOfSight } from "../canvas/canvas-measure.ts";
import { previewCanvas } from "../canvas/canvas-preview.ts";

export function createClientConnection(): Connection {
  const override = new URLSearchParams(location.search).get("ws");
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const url =
    override !== null && override.length > 0
      ? override
      : `${protocol}//${location.host}/api/control`;
  return open(webSocketDial(url), {
    serving: {
      canvas: {
        "canvas.render": (params, { signal }) => drawCanvasOutOfSight(params, signal),
        "canvas.preview": (params, { signal }) => previewCanvas(params, signal),
      },
    },
  });
}
