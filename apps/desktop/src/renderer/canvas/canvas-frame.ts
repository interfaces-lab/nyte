import {
  canvasStartHeight,
  clampCanvasHeight,
  initializeResult,
  renderNotification,
} from "@nyte-ai/canvas/protocol";
import type {
  CanvasHostContext,
  CanvasHostInfo,
  CanvasLayoutFinding,
  CanvasLibrary,
  CanvasModule,
  CanvasState as SavedState,
  JsonRpcId,
  ShellMessage,
} from "@nyte-ai/canvas/protocol";

export type CanvasPost = ReturnType<typeof renderNotification>;

interface CanvasState {
  readonly height: number | null;
}

type CanvasFrameEffect =
  | { readonly kind: "post"; readonly message: CanvasPost }
  | { readonly kind: "rendered" }
  | { readonly kind: "height"; readonly height: number }
  | { readonly kind: "open-link"; readonly id: JsonRpcId; readonly url: string }
  | { readonly kind: "library"; readonly name: CanvasLibrary }
  | { readonly kind: "state"; readonly state: SavedState }
  | { readonly kind: "layout"; readonly findings: readonly CanvasLayoutFinding[] }
  | { readonly kind: "error"; readonly phase: "load" | "render"; readonly message: string };

export function canvasFrameHeight(canvas: CanvasState, reported: number | undefined): number {
  return reported === undefined ? canvasStartHeight(canvas) : clampCanvasHeight(reported);
}

export function canvasFrameEffects(
  message: ShellMessage,
  frame: {
    readonly hostInfo: CanvasHostInfo;
    readonly hostContext: CanvasHostContext;
    readonly module: CanvasModule;
  },
): readonly CanvasFrameEffect[] {
  switch (message.kind) {
    case "initialize":
      return [
        {
          kind: "post",
          message: initializeResult(message.id, frame.hostInfo, frame.hostContext),
        },
      ];
    case "initialized":
      return [{ kind: "post", message: renderNotification(frame.module) }, { kind: "rendered" }];
    case "size":
      return [{ kind: "height", height: clampCanvasHeight(message.height) }];
    case "open-link":
      return [{ kind: "open-link", id: message.id, url: message.url }];
    case "library":
      return [{ kind: "library", name: message.name }];
    case "state":
      return [{ kind: "state", state: message.state }];
    case "layout":
      return [{ kind: "layout", findings: message.findings }];
    case "error":
      return [{ kind: "error", phase: message.phase, message: message.message }];
  }
}
