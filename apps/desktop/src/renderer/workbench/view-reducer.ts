import { activeEditorFile, changesScopeValue, matchingBrowserTab, tabSlot } from "./model.ts";
import type {
  KindTab,
  WorkbenchChangesScope,
  WorkbenchTab,
  WorkbenchTabId,
  WorkbenchViewState,
} from "./model.ts";

type ChangesTab = KindTab<"changes">;

type WorkbenchTabPatch =
  | {
      readonly kind: "changes";
      readonly patch: Partial<
        Pick<ChangesTab, "scope" | "selectedPath" | "pathRevealRevision" | "scrollTop">
      >;
    }
  | {
      readonly kind: "file";
      readonly patch: Partial<Pick<KindTab<"file">, "path" | "preview">>;
    }
  | { readonly kind: "browser"; readonly patch: { readonly url: string } };

export type ChangesTabPatch = Extract<WorkbenchTabPatch, { readonly kind: "changes" }>["patch"];

export type WorkbenchViewAction =
  | { readonly kind: "open"; readonly tab: WorkbenchTab; readonly activate: boolean }
  | { readonly kind: "add"; readonly tab: WorkbenchTab; readonly activate: boolean }
  | {
      readonly kind: "open-file";
      readonly tab: KindTab<"file">;
      /** The preview tab the file takes the place of. */
      readonly replace: WorkbenchTabId | undefined;
    }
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
    case "open": {
      const existing =
        action.tab.kind === "browser"
          ? matchingBrowserTab(state.tabs, action.tab)
          : state.tabs.find((tab) => tab.kind === action.tab.kind);

      if (existing === undefined) return addTab(state, action.tab, action.activate);

      return action.activate ? activate(state, existing.id) : state;
    }

    case "add": {
      if (state.tabs.some((tab) => tab.id === action.tab.id)) return state;
      const next = addTab(state, action.tab, action.activate);

      return next.active === null ? { ...next, active: action.tab.id } : next;
    }

    case "open-file": {
      const existing = state.tabs.find(
        (tab) => tab.kind === "file" && tab.path === action.tab.path,
      );

      if (existing === undefined) {
        return addTab(
          { ...state, tabs: state.tabs.filter((tab) => tab.id !== action.replace) },
          action.tab,
          true,
        );
      }

      const pinned = action.tab.preview
        ? state
        : patch(state, existing.id, { kind: "file", patch: { preview: false } });

      return activate(pinned, existing.id);
    }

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
  const tab = state.tabs.find((candidate) => candidate.id === id);

  if (tab?.kind === "editor") {
    const file = activeEditorFile(state);

    if (file !== undefined) return activate(state, file.id);
  }

  const file = tab?.kind === "file" ? id : state.file;

  if (state.active === id && state.expanded && state.file === file) return state;

  return { ...state, active: id, expanded: true, file };
}

function fileNeighbour(tabs: readonly WorkbenchTab[], id: WorkbenchTabId): WorkbenchTabId | null {
  const files = tabs.filter((tab) => tab.kind === "file");
  const index = files.findIndex((tab) => tab.id === id);

  return files[index + 1]?.id ?? files[index - 1]?.id ?? null;
}

function close(state: WorkbenchViewState, id: WorkbenchTabId): WorkbenchViewState {
  const index = state.tabs.findIndex((tab) => tab.id === id);
  const closed = state.tabs[index];

  if (closed === undefined) return state;
  const tabs = state.tabs.filter((tab) => tab.id !== id);
  const sibling = closed.kind === "file" ? fileNeighbour(state.tabs, id) : null;
  const file = state.file === id ? sibling : state.file;

  const editor =
    closed.kind === "file" && sibling === null
      ? tabs.find((tab) => tab.kind === "editor")?.id
      : undefined;

  const active =
    state.active === id
      ? (sibling ?? editor ?? tabs[index]?.id ?? tabs[index - 1]?.id ?? null)
      : state.active;

  const slot = tabSlot(closed);

  return {
    ...state,
    tabs,
    active,
    file,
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
  switch (change.kind) {
    case "changes": {
      if (tab.kind !== "changes") return tab;
      const next = { ...tab, ...change.patch };

      return changesScopeValue(next.scope) === changesScopeValue(tab.scope) &&
        next.selectedPath === tab.selectedPath &&
        next.pathRevealRevision === tab.pathRevealRevision &&
        next.scrollTop === tab.scrollTop
        ? tab
        : next;
    }

    case "file": {
      if (tab.kind !== "file") return tab;
      const next = { ...tab, ...change.patch };

      return next.path === tab.path && next.preview === tab.preview ? tab : next;
    }

    case "browser":
      return tab.kind !== "browser" || tab.url === change.patch.url
        ? tab
        : { ...tab, url: change.patch.url };

    default: {
      const _exhaustive: never = change;

      return _exhaustive;
    }
  }
}
