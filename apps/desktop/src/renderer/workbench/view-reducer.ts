import type { Bench, BenchTabPatch, DeskOp } from "../layout/desk.ts";
import { findGroup, listPanes, shownPane } from "../layout/tree.ts";
import type { Layout, LayoutAction, Place } from "../layout/tree.ts";
import { benchTab, deskNode, deskPane, deskScope, UNREVEALED } from "./bench-view.ts";
import type { ChangesPresentation, WorkbenchPresentation } from "./bench-view.ts";
import {
  activeEditorFile,
  changesScopeValue,
  matchingBrowserTab,
  matchingCanvasTab,
  tabSlot,
} from "./model.ts";
import { addGroup, runLayout, slotTab } from "./workbench-layout.ts";
import type {
  KindTab,
  WorkbenchChangesScope,
  WorkbenchTab,
  WorkbenchTabId,
  WorkbenchViewKey,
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
  | {
      readonly kind: "open";
      readonly tab: WorkbenchTab;
      readonly activate: boolean;
    }
  | {
      readonly kind: "add";
      readonly tab: WorkbenchTab;
      readonly activate: boolean;
    }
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
  | {
      readonly kind: "patch";
      readonly id: WorkbenchTabId;
      readonly change: WorkbenchTabPatch;
    }
  | { readonly kind: "toggle" }
  | { readonly kind: "set-width"; readonly pixels: number }
  | { readonly kind: "toggle-sidebar"; readonly slot: string }
  | { readonly kind: "layout"; readonly action: LayoutAction<string> }
  | { readonly kind: "toggle-maximized" }
  | { readonly kind: "move-tab"; readonly id: string; readonly index: number };

/** What an action starts from: the folder's bench on the desk, and this device's view of it. */
export interface WorkbenchPlanInput {
  readonly folder: WorkbenchViewKey;
  readonly bench: Bench | undefined;
  /** The bench as this device shows it, `benchView(bench, presentation)`. */
  readonly view: WorkbenchViewState;
  readonly presentation: WorkbenchPresentation;
}

/** What an action does: the ops that change the shared arrangement, and this device's presentation after them. */
export interface WorkbenchPlan {
  readonly ops: readonly DeskOp[];
  readonly presentation: WorkbenchPresentation;
}

/**
 * Turns an action into desk ops and this device's presentation. The tabs and their layout are the
 * desk's, so opening, closing, patching and arranging become ops on the folder's bench; which tab
 * has the focus, the panel and the Changes positions stay here. A focus that has a stack show
 * another tab, or unfolds or unzooms a group, sends `pane.activate`, since that much of the layout
 * is shared. A tab whose slot has no pane yet goes into the group that last had the focus on its
 * kind, else the focused group, resolved to `bench.add`'s place since the focus is this device's;
 * one added behind sends `pane.activate` so its group keeps showing what it showed. Closing a file
 * hands the focus to the file beside it, then to the empty Editor; another tab to its neighbour in
 * its stack, else to the group focused before. A `layout` action runs on the kit first, which
 * decides the focus it leaves; it ignores `open`, `replace` and `close`, which the tabs decide.
 * `move-tab` takes a tab or a slot by ID.
 */
export function planView(input: WorkbenchPlanInput, action: WorkbenchViewAction): WorkbenchPlan {
  const { view, presentation } = input;
  const unchanged: WorkbenchPlan = { ops: [], presentation };

  switch (action.kind) {
    case "open": {
      const existing =
        action.tab.kind === "browser"
          ? matchingBrowserTab(view.tabs, action.tab)
          : action.tab.kind === "canvas"
            ? matchingCanvasTab(view.tabs, action.tab)
            : view.tabs.find((tab) => tab.kind === action.tab.kind);

      if (existing === undefined) return addTab(input, action.tab, action.activate);

      return action.activate ? focusTab(input, presentation, view.tabs, existing.id) : unchanged;
    }

    case "add":
      return view.tabs.some((tab) => tab.id === action.tab.id)
        ? unchanged
        : addTab(input, action.tab, action.activate);
    case "open-file":
      return openFile(input, action.tab, action.replace);
    case "open-changes":
      return openChanges(input, action);
    case "activate":
      return view.tabs.some((tab) => tab.id === action.id)
        ? focusTab(input, presentation, view.tabs, action.id)
        : unchanged;
    case "close":
      return close(input, action.id);
    case "patch":
      return patch(input, presentation, action.id, action.change);
    case "toggle":
      return { ops: [], presentation: { ...presentation, expanded: !view.expanded } };
    case "set-width": {
      const pixels = Math.round(action.pixels);

      return presentation.width.pixels === pixels
        ? unchanged
        : { ops: [], presentation: { ...presentation, width: { pixels } } };
    }

    case "toggle-sidebar": {
      const { sidebars } = presentation;

      return {
        ops: [],
        presentation: {
          ...presentation,
          sidebars: sidebars.includes(action.slot)
            ? sidebars.filter((slot) => slot !== action.slot)
            : [...sidebars, action.slot],
        },
      };
    }

    case "layout":
      return arrange(input, action.action);
    case "toggle-maximized":
      return {
        ops: [],
        presentation: presentation.maximized
          ? { ...presentation, maximized: false }
          : { ...presentation, maximized: true, expanded: true },
      };
    case "move-tab": {
      const tab = view.tabs.find((candidate) => candidate.id === action.id);

      return arrange(input, {
        kind: "reorder",
        pane: tab === undefined ? action.id : tabSlot(tab),
        index: action.index,
      });
    }

    default: {
      const _exhaustive: never = action;

      return _exhaustive;
    }
  }
}

function holds(layout: Layout<string> | null, slot: string): boolean {
  return layout !== null && listPanes(layout.root).some((pane) => pane.id === slot);
}

function reveal(input: WorkbenchPlanInput, layout: Layout<string> | null, slot: string): DeskOp[] {
  if (layout === null || !holds(layout, slot)) return [];
  const after = runLayout(layout, { kind: "focus", pane: slot });

  if (after.root === layout.root && after.zoom === layout.zoom) return [];
  const pane = deskPane(input.bench, slot);

  return pane === undefined
    ? []
    : [{ kind: "pane.activate", layout: { bench: input.folder }, pane }];
}

function focusTab(
  input: WorkbenchPlanInput,
  presentation: WorkbenchPresentation,
  tabs: readonly WorkbenchTab[],
  id: WorkbenchTabId,
  layout: Layout<string> | null = input.view.layout,
): WorkbenchPlan {
  const tab = tabs.find((candidate) => candidate.id === id);

  if (tab?.kind === "editor") {
    const file = activeEditorFile({ ...input.view, tabs });

    if (file !== undefined) return focusTab(input, presentation, tabs, file.id, layout);
  }

  const slot = tab === undefined ? undefined : tabSlot(tab);

  return {
    ops: slot === undefined ? [] : reveal(input, layout, slot),
    presentation: {
      ...presentation,
      active: id,
      expanded: true,
      file: tab?.kind === "file" ? id : presentation.file,
      focus:
        slot === undefined
          ? presentation.focus
          : [slot, ...presentation.focus.filter((entry) => entry !== slot)],
    },
  };
}

function withChanges(
  presentation: WorkbenchPresentation,
  id: WorkbenchTabId,
  changes: ChangesPresentation | undefined,
): WorkbenchPresentation {
  const next = new Map(presentation.changes);

  if (changes === undefined) next.delete(id);
  else next.set(id, changes);

  return { ...presentation, changes: next };
}

function changesPosition(tab: WorkbenchTab): ChangesPresentation | undefined {
  if (tab.kind !== "changes") return undefined;
  const { selectedPath, pathRevealRevision, scrollTop } = tab;

  return selectedPath === UNREVEALED.selectedPath &&
    pathRevealRevision === UNREVEALED.pathRevealRevision &&
    scrollTop === UNREVEALED.scrollTop
    ? undefined
    : { selectedPath, pathRevealRevision, scrollTop };
}

function addTab(input: WorkbenchPlanInput, tab: WorkbenchTab, activate: boolean): WorkbenchPlan {
  const { view, bench, folder } = input;
  const slot = tabSlot(tab);
  const layout = view.layout;
  const group =
    layout === null || holds(layout, slot) ? undefined : addGroup(layout, view.tabs, tab);
  const place: Place | undefined =
    group === undefined ? undefined : { kind: "into", target: deskNode(bench, group.id) };

  const add: DeskOp =
    place === undefined
      ? { kind: "bench.add", folder, bench_tab: benchTab(tab) }
      : { kind: "bench.add", folder, bench_tab: benchTab(tab), place };

  const changes = changesPosition(tab);
  const presentation =
    changes === undefined ? input.presentation : withChanges(input.presentation, tab.id, changes);

  if (activate) {
    const focused = focusTab(input, presentation, [...view.tabs, tab], tab.id);

    return { ops: [add, ...focused.ops], presentation: focused.presentation };
  }

  const shown = group === undefined ? undefined : deskPane(bench, shownPane(group).id);

  return {
    ops:
      shown === undefined
        ? [add]
        : [add, { kind: "pane.activate", layout: { bench: folder }, pane: shown }],
    presentation: { ...presentation, active: view.active ?? tab.id },
  };
}

function openFile(
  input: WorkbenchPlanInput,
  tab: KindTab<"file">,
  replace: WorkbenchTabId | undefined,
): WorkbenchPlan {
  const { view, folder } = input;
  const existing = view.tabs.find((entry) => entry.kind === "file" && entry.path === tab.path);

  if (existing !== undefined) {
    const pinned = tab.preview
      ? { ops: [], presentation: input.presentation }
      : patch(input, input.presentation, existing.id, {
          kind: "file",
          patch: { preview: false },
        });
    const focused = focusTab(input, pinned.presentation, view.tabs, existing.id);

    return { ops: [...pinned.ops, ...focused.ops], presentation: focused.presentation };
  }

  const added = addTab(input, tab, true);

  if (replace === undefined || !view.tabs.some((entry) => entry.id === replace)) return added;

  return {
    ops: [...added.ops, { kind: "bench.close", folder, tab: replace }],
    presentation: withChanges(added.presentation, replace, undefined),
  };
}

function openChanges(
  input: WorkbenchPlanInput,
  action: Extract<WorkbenchViewAction, { readonly kind: "open-changes" }>,
): WorkbenchPlan {
  const existing = input.view.tabs.find((tab) => tab.kind === "changes");
  const reveal = action.path === null ? 0 : 1;

  if (existing === undefined) {
    return addTab(
      input,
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

  const patched = patch(input, input.presentation, existing.id, {
    kind: "changes",
    patch: {
      scope: action.scope,
      selectedPath: action.path,
      pathRevealRevision: existing.pathRevealRevision + reveal,
      scrollTop: 0,
    },
  });
  const focused = focusTab(input, patched.presentation, input.view.tabs, existing.id);

  return { ops: [...patched.ops, ...focused.ops], presentation: focused.presentation };
}

function successorSlot(layout: Layout<string> | null, slot: string): string | undefined {
  if (layout === null) return undefined;
  const group = findGroup(layout.root, slot);

  if (group?.kind === "stack") {
    const at = group.panes.findIndex((pane) => pane.id === slot);

    return (group.panes[at + 1] ?? group.panes[at - 1])?.id;
  }

  const panes = new Set(listPanes(layout.root).map((pane) => pane.id));

  return layout.focus.find((id) => id !== slot && panes.has(id));
}

function fileNeighbour(tabs: readonly WorkbenchTab[], id: WorkbenchTabId): WorkbenchTabId | null {
  const files = tabs.filter((tab) => tab.kind === "file");
  const index = files.findIndex((tab) => tab.id === id);

  return files[index + 1]?.id ?? files[index - 1]?.id ?? null;
}

function close(input: WorkbenchPlanInput, id: WorkbenchTabId): WorkbenchPlan {
  const { view, presentation, folder } = input;
  const index = view.tabs.findIndex((tab) => tab.id === id);
  const closed = view.tabs[index];

  if (closed === undefined) return { ops: [], presentation };
  const tabs = view.tabs.filter((tab) => tab.id !== id);
  const sibling = closed.kind === "file" ? fileNeighbour(view.tabs, id) : null;
  const file = view.file === id ? sibling : view.file;

  const editor =
    closed.kind === "file" && sibling === null
      ? tabs.find((tab) => tab.kind === "editor")?.id
      : undefined;

  const slot = tabSlot(closed);
  const slotGone = !tabs.some((tab) => tabSlot(tab) === slot);
  const successor = slotGone ? successorSlot(view.layout, slot) : undefined;

  const neighbour =
    successor === undefined ? undefined : slotTab({ ...view, tabs, file }, successor);

  const active =
    view.active === id
      ? (sibling ?? editor ?? neighbour ?? tabs[index]?.id ?? tabs[index - 1]?.id ?? null)
      : view.active;

  const remaining =
    slotGone && view.layout !== null ? runLayout(view.layout, { kind: "close", pane: slot }) : null;
  const activeTab = tabs.find((tab) => tab.id === active);
  const shown =
    remaining === null || activeTab === undefined
      ? []
      : reveal(input, remaining, tabSlot(activeTab));

  return {
    ops: [{ kind: "bench.close", folder, tab: id }, ...shown],
    presentation: {
      ...withChanges(presentation, id, undefined),
      active,
      file,
      expanded: view.expanded && active !== null,
      sidebars: slotGone
        ? presentation.sidebars.filter((open) => open !== slot)
        : presentation.sidebars,
      focus: slotGone ? presentation.focus.filter((entry) => entry !== slot) : presentation.focus,
    },
  };
}

function patchOps(
  input: WorkbenchPlanInput,
  id: WorkbenchTabId,
  patch: BenchTabPatch,
): readonly DeskOp[] {
  return Object.keys(patch).length > 0
    ? [{ kind: "bench.set", folder: input.folder, tab: id, patch }]
    : [];
}

function patch(
  input: WorkbenchPlanInput,
  presentation: WorkbenchPresentation,
  id: WorkbenchTabId,
  change: WorkbenchTabPatch,
): WorkbenchPlan {
  const tab = input.view.tabs.find((candidate) => candidate.id === id);
  const unchanged = { ops: [], presentation };

  switch (change.kind) {
    case "changes": {
      if (tab?.kind !== "changes") return unchanged;
      const next = { ...tab, ...change.patch };
      const scoped = changesScopeValue(next.scope) !== changesScopeValue(tab.scope);
      const moved =
        next.selectedPath !== tab.selectedPath ||
        next.pathRevealRevision !== tab.pathRevealRevision ||
        next.scrollTop !== tab.scrollTop;

      return {
        ops: scoped ? patchOps(input, id, { scope: deskScope(next.scope) }) : [],
        presentation: moved ? withChanges(presentation, id, changesPosition(next)) : presentation,
      };
    }

    case "file": {
      if (tab?.kind !== "file") return unchanged;
      const { path, preview } = change.patch;

      return {
        ops: patchOps(input, id, {
          ...(path === undefined || path === tab.path ? {} : { path }),
          ...(preview === undefined || preview === tab.preview ? {} : { preview }),
        }),
        presentation,
      };
    }

    case "browser":
      return tab?.kind !== "browser" || tab.url === change.patch.url
        ? unchanged
        : { ops: patchOps(input, id, { url: change.patch.url }), presentation };
    default: {
      const _exhaustive: never = change;

      return _exhaustive;
    }
  }
}

function arrangeOps(
  input: WorkbenchPlanInput,
  layout: Layout<string>,
  after: Layout<string>,
  action: LayoutAction<string>,
): readonly DeskOp[] | undefined {
  const { bench } = input;
  const target = { bench: input.folder };

  switch (action.kind) {
    case "focus":
      return reveal(input, layout, action.pane);
    case "move":
      return [
        {
          kind: "pane.move",
          layout: target,
          pane: deskNode(bench, action.pane),
          place: { ...action.place, target: deskNode(bench, action.place.target) },
        },
      ];
    case "reorder":
      return [
        {
          kind: "pane.reorder",
          layout: target,
          pane: deskNode(bench, action.pane),
          index: action.index,
        },
      ];

    case "resize":
      return [{ kind: "pane.resize", layout: target, split: action.split, sizes: action.sizes }];
    case "zoom": {
      if (after.zoom === layout.zoom) return [];
      const pane = action.pane === null ? undefined : deskPane(bench, action.pane);

      return pane === undefined
        ? [{ kind: "pane.zoom", layout: target }]
        : [{ kind: "pane.zoom", layout: target, pane }];
    }

    case "collapse":
      return after.root === layout.root
        ? []
        : [
            {
              kind: "pane.collapse",
              layout: target,
              node: deskNode(bench, action.node),
              collapsed: action.collapsed,
            },
          ];
    case "open":
    case "replace":
    case "close":
      return undefined;
    default: {
      const _exhaustive: never = action;

      return _exhaustive;
    }
  }
}

function arrange(input: WorkbenchPlanInput, action: LayoutAction<string>): WorkbenchPlan {
  const { view, presentation } = input;
  const layout = view.layout;
  const unchanged = { ops: [], presentation };

  if (layout === null) return unchanged;
  const after = runLayout(layout, action);

  if (after === layout) return unchanged;
  const ops = arrangeOps(input, layout, after, action);

  if (ops === undefined) return unchanged;
  const focus = [...after.focus];
  const shown = view.tabs.find((tab) => tab.id === view.active);

  if (shown !== undefined && tabSlot(shown) === after.focus[0]) {
    return { ops, presentation: { ...presentation, focus } };
  }

  const id = slotTab({ ...view, layout: after }, after.focus[0]);
  const tab = view.tabs.find((candidate) => candidate.id === id);

  return {
    ops,
    presentation:
      id === undefined
        ? { ...presentation, focus }
        : {
            ...presentation,
            focus,
            active: id,
            expanded: true,
            file: tab?.kind === "file" ? id : presentation.file,
          },
  };
}
