/** The panels the surface grows into past its menu. */
export type PanelMode = "camera" | "photos";

/**
 * What a menu row hands to the system first: a permission prompt, the Files picker, the
 * shared-photos sheet or the pasteboard.
 */
export type Handoff = PanelMode | "manage" | "files" | "paste";

/** The one thing the surface is busy with: a system prompt or picker for `handoff`, or the shutter. */
export type SurfaceTask =
  | { readonly kind: "asking"; readonly handoff: Handoff }
  | { readonly kind: "capturing" };

export interface SurfaceState {
  /** The panel that is mounted, and whether it is grown or shrinking back to the menu. */
  readonly panel: { readonly mode: PanelMode; readonly extended: boolean } | undefined;
  readonly task: SurfaceTask | undefined;
  /** Why the panel can't show what it should. */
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

/** The menu row whose spinner shows while the system has its prompt or picker up. */
export function busyHandoff(task: SurfaceTask | undefined): Handoff | undefined {
  return task?.kind === "asking" ? task.handoff : undefined;
}
