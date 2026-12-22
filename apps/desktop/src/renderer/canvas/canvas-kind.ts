import type { IdChat } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { defineTabKind } from "../workbench/kinds.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";

declare module "../workbench/model.ts" {
  interface TabFields {
    readonly canvas: { readonly chat: IdChat; readonly canvas: string; readonly version: number };
  }
}

const CanvasState = Type.Object({
  canvas: Type.String({ minLength: 1 }),
  version: Type.Integer({ minimum: 1 }),
});

defineTabKind({
  kind: "canvas",
  label: "Canvas",
  icon: "canvas-grid",
  read: ({ id, refs, state }) =>
    refs?.chat !== undefined && Value.Check(CanvasState, state)
      ? { id, kind: "canvas", chat: refs.chat, canvas: state.canvas, version: state.version }
      : undefined,
  write: ({ chat, canvas, version }) => ({ refs: { chat }, state: { canvas, version } }),
  same: (open, wanted) =>
    open.chat === wanted.chat && open.canvas === wanted.canvas && open.version === wanted.version,
  name: ({ version }) => `Canvas v${String(version)}`,
});

export function pinCanvas(
  view: WorkbenchViewKey,
  canvas: { readonly chat: IdChat; readonly canvas: string; readonly version: number },
): void {
  workbench.dispatch(view, {
    kind: "open",
    tab: { id: crypto.randomUUID(), kind: "canvas", ...canvas },
    activate: true,
  });
}
