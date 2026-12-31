export type PanelMode = "camera" | "photos";

export type Handoff = PanelMode | "manage" | "files" | "paste";

export type SurfaceTask =
  | { readonly kind: "asking"; readonly handoff: Handoff }
  | { readonly kind: "capturing" };

export interface SurfaceState {
  readonly panel: { readonly mode: PanelMode; readonly extended: boolean } | undefined;
  readonly task: SurfaceTask | undefined;
  readonly notice: string | undefined;
}

export type SurfaceAction =
  | { readonly kind: "ask"; readonly handoff: Handoff }
  | { readonly kind: "extend"; readonly mode: PanelMode; readonly notice: string | undefined }
  | { readonly kind: "collapse" }
  | { readonly kind: "unmount" }
  | { readonly kind: "capture" }
  | { readonly kind: "end" };

export const INITIAL_SURFACE: SurfaceState = {
  panel: undefined,
  task: undefined,
  notice: undefined,
};

export function surfaceReducer(state: SurfaceState, action: SurfaceAction): SurfaceState {
  switch (action.kind) {
    case "ask":
      return { ...state, task: { kind: "asking", handoff: action.handoff }, notice: undefined };
    case "extend":
      return {
        panel: { mode: action.mode, extended: true },
        task: undefined,
        notice: action.notice,
      };
    case "collapse":
      return state.panel === undefined
        ? state
        : { ...state, panel: { ...state.panel, extended: false } };
    case "unmount":
      return state.panel?.extended === false ? { ...state, panel: undefined } : state;
    case "capture":
      return { ...state, task: { kind: "capturing" } };
    case "end":
      return { ...state, task: undefined };
    default: {
      const exhaustive: never = action;

      return exhaustive;
    }
  }
}

export function busyHandoff(task: SurfaceTask | undefined): Handoff | undefined {
  return task?.kind === "asking" ? task.handoff : undefined;
}

/** Measures the grid in the open panel, independent of the menu's animated scale. */
export function photoGrid(width: number, gap: number) {
  const numColumns = 3;
  const cellSize = (width - gap * (numColumns - 1)) / numColumns;
  return { numColumns, cellSize, getFixedItemSize: () => cellSize };
}
