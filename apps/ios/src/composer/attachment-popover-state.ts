import type { RecentPhoto } from "../media/recent-photos.ts";

/** The panels the popover grows into. */
export type PanelMode = "camera" | "photos";

/** What the popover hands to the system: a permission prompt, the Files picker or the shared-photos sheet. */
export type Handoff = PanelMode | "manage" | "files";

export type FilesOutcome =
  | { readonly kind: "cancelled" }
  | { readonly kind: "picked"; readonly uris: readonly string[] }
  | { readonly kind: "failed" };

/**
 * The one thing the popover is busy with. A handoff is `requesting` while it checks access,
 * `presenting` while the system UI is up over a blank window, `dismissing` while that window goes
 * away, and `returning` until the popover is back on screen, which may open a panel.
 */
export type PopoverTask =
  | { readonly kind: "requesting"; readonly handoff: Handoff }
  | { readonly kind: "presenting"; readonly handoff: Handoff }
  | { readonly kind: "dismissing"; readonly handoff: Handoff; readonly files: FilesOutcome }
  | { readonly kind: "returning"; readonly handoff: Handoff }
  | { readonly kind: "adding" }
  | { readonly kind: "capturing" };

export interface PopoverState {
  /** The panel that is mounted, and whether it is grown or shrinking back to the list. */
  readonly panel: { readonly mode: PanelMode; readonly extended: boolean } | undefined;
  readonly task: PopoverTask | undefined;
  /** Why the panel can't show what it should. */
  readonly notice: string | undefined;
  readonly selected: readonly RecentPhoto[];
}

export type PopoverAction =
  | { readonly kind: "request"; readonly handoff: Handoff }
  | { readonly kind: "present"; readonly handoff: Handoff }
  | { readonly kind: "dismiss"; readonly files: FilesOutcome; readonly notice: string | undefined }
  | { readonly kind: "return" }
  | { readonly kind: "extend"; readonly mode: PanelMode; readonly notice: string | undefined }
  | { readonly kind: "collapse" }
  | { readonly kind: "unmount" }
  | { readonly kind: "toggle"; readonly photo: RecentPhoto; readonly remaining: number }
  | { readonly kind: "begin"; readonly task: "adding" | "capturing" }
  | { readonly kind: "end"; readonly notice: string | undefined };

export const INITIAL_POPOVER: PopoverState = {
  panel: undefined,
  task: undefined,
  notice: undefined,
  selected: [],
};

export function popoverReducer(state: PopoverState, action: PopoverAction): PopoverState {
  switch (action.kind) {
    case "request":
      return {
        ...state,
        task: { kind: "requesting", handoff: action.handoff },
        notice: undefined,
        selected: [],
      };
    case "present":
      return { ...state, task: { kind: "presenting", handoff: action.handoff } };
    case "dismiss":
      if (state.task?.kind !== "presenting") return state;

      return {
        ...state,
        task: { kind: "dismissing", handoff: state.task.handoff, files: action.files },
        notice: action.notice ?? state.notice,
      };
    case "return":
      return state.task?.kind === "dismissing"
        ? { ...state, task: { kind: "returning", handoff: state.task.handoff } }
        : state;
    case "extend":
      return {
        ...state,
        panel: { mode: action.mode, extended: true },
        task: undefined,
        notice: action.notice,
      };
    case "collapse":
      return state.panel === undefined
        ? state
        : { ...state, panel: { ...state.panel, extended: false }, selected: [] };
    case "unmount":
      return state.panel?.extended === false ? { ...state, panel: undefined } : state;
    case "toggle":
      return { ...state, selected: toggled(state.selected, action.photo, action.remaining) };
    case "begin":
      return { ...state, task: { kind: action.task } };
    case "end":
      return { ...state, task: undefined, notice: action.notice ?? state.notice };
    default: {
      const exhaustive: never = action;

      return exhaustive;
    }
  }
}

/** The handoff a row's spinner belongs to while the popover works on it. */
export function busyHandoff(task: PopoverTask | undefined): Handoff | undefined {
  if (task === undefined || task.kind === "adding" || task.kind === "capturing") return undefined;

  return task.handoff;
}

function toggled(
  selected: readonly RecentPhoto[],
  photo: RecentPhoto,
  remaining: number,
): readonly RecentPhoto[] {
  if (selected.some((item) => item.id === photo.id)) {
    return selected.filter((item) => item.id !== photo.id);
  }

  return selected.length >= remaining ? selected : [...selected, photo];
}
