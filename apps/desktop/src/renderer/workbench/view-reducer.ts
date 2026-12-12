import { changesScopeValue, tabSlot } from "./model.ts";
import type {
  KindTab,
  WorkbenchChangesScope,
  WorkbenchTab,
  WorkbenchTabId,
  WorkbenchViewState,
} from "./model.ts";

type ChangesTab = KindTab<"changes">;

interface WorkbenchTabPatch {
  readonly kind: "changes";
  readonly patch: Partial<
    Pick<ChangesTab, "scope" | "selectedPath" | "pathRevealRevision" | "scrollTop">
  >;
}

export type ChangesTabPatch = WorkbenchTabPatch["patch"];

export type WorkbenchViewAction =
  | {
      readonly kind: "open-changes";
      readonly id: WorkbenchTabId;
      readonly scope: WorkbenchChangesScope;
      readonly path: string | null;
    }
  | { readonly kind: "activate"; readonly id: WorkbenchTabId }
  | { readonly kind: "close"; readonly id: WorkbenchTabId }
  | { readonly kind: "patch"; readonly id: WorkbenchTabId; readonly change: WorkbenchTabPatch }
  | { readonly kind: "toggle" }
  | { readonly kind: "set-width"; readonly pixels: number }
  | { readonly kind: "toggle-sidebar"; readonly slot: string };

export function reduceView(
  state: WorkbenchViewState,
  action: WorkbenchViewAction,
): WorkbenchViewState {
  switch (action.kind) {
    case "open-changes": {
      const existing = state.tabs.find((tab) => tab.kind === "changes");
      const reveal = action.path === null ? 0 : 1;

      if (existing === undefined) {
        return addTab(
          state,
          {
            id: action.id,
            kind: "changes",
            scope: action.scope,
            selectedPath: action.path,
            pathRevealRevision: reveal,
            scrollTop: 0,
          },
          true,
        );
      }

      return activate(
        patch(state, existing.id, {
          kind: "changes",
          patch: {
            scope: action.scope,
            selectedPath: action.path,
            pathRevealRevision: existing.pathRevealRevision + reveal,
            scrollTop: 0,
          },
        }),
        existing.id,
      );
    }

    case "activate":
      return state.tabs.some((tab) => tab.id === action.id) ? activate(state, action.id) : state;
    case "close":
      return close(state, action.id);
    case "patch":
      return patch(state, action.id, action.change);
    case "toggle":
      return { ...state, expanded: !state.expanded };
    case "set-width": {
      const pixels = Math.round(action.pixels);

      return state.width.pixels === pixels ? state : { ...state, width: { pixels } };
    }

    case "toggle-sidebar":
      return {
        ...state,
        sidebars: state.sidebars.includes(action.slot)
          ? state.sidebars.filter((slot) => slot !== action.slot)
          : [...state.sidebars, action.slot],
      };
    default: {
      const _exhaustive: never = action;

      return _exhaustive;
    }
  }
}

function addTab(
  state: WorkbenchViewState,
  tab: WorkbenchTab,
  activateTab: boolean,
): WorkbenchViewState {
  const tabs = [...state.tabs, tab];

  return activateTab ? activate({ ...state, tabs }, tab.id) : { ...state, tabs };
}

function activate(state: WorkbenchViewState, id: WorkbenchTabId): WorkbenchViewState {
  if (state.active === id && state.expanded) return state;

  return { ...state, active: id, expanded: true };
}

function close(state: WorkbenchViewState, id: WorkbenchTabId): WorkbenchViewState {
  const index = state.tabs.findIndex((tab) => tab.id === id);
  const closed = state.tabs[index];

  if (closed === undefined) return state;
  const tabs = state.tabs.filter((tab) => tab.id !== id);

  const active =
    state.active === id ? (tabs[index]?.id ?? tabs[index - 1]?.id ?? null) : state.active;

  const slot = tabSlot(closed);

  return {
    ...state,
    tabs,
    active,
    expanded: state.expanded && active !== null,
    sidebars: tabs.some((tab) => tabSlot(tab) === slot)
      ? state.sidebars
      : state.sidebars.filter((open) => open !== slot),
  };
}

function patch(
  state: WorkbenchViewState,
  id: WorkbenchTabId,
  change: WorkbenchTabPatch,
): WorkbenchViewState {
  const tab = state.tabs.find((candidate) => candidate.id === id);

  if (tab === undefined) return state;
  const next = patchTab(tab, change);

  return next === tab
    ? state
    : { ...state, tabs: state.tabs.map((candidate) => (candidate === tab ? next : candidate)) };
}

function patchTab(tab: WorkbenchTab, change: WorkbenchTabPatch): WorkbenchTab {
  const next = { ...tab, ...change.patch };

  return changesScopeValue(next.scope) === changesScopeValue(tab.scope) &&
    next.selectedPath === tab.selectedPath &&
    next.pathRevealRevision === tab.pathRevealRevision &&
    next.scrollTop === tab.scrollTop
    ? tab
    : next;
}
