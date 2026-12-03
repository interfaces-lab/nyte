import type { IconName } from "@nyte-ai/ui/icon";
import type { ClientCapabilities } from "../contract/client-actions.ts";
import { workbenchLaunchers } from "./app-shape.ts";
import {
  activeEditorFile,
  EDITOR_SLOT,
  tabSlot,
  WORKBENCH_KINDS,
  workbenchShowsChat,
  workbenchTabAvailable,
  workbenchTabLabel,
} from "./model.ts";
import type {
  LaunchKind,
  WorkbenchScope,
  WorkbenchStripTab,
  WorkbenchTab,
  WorkbenchViewState,
} from "./model.ts";

export function visibleTabs(
  view: WorkbenchViewState,
  scope: WorkbenchScope,
  capabilities: ClientCapabilities,
): readonly WorkbenchTab[] {
  return view.tabs.filter(
    (tab) =>
      workbenchTabAvailable(scope, tab.kind, capabilities) &&
      (tab.kind !== "file" || tab.group === view.group),
  );
}

export function workbenchStripTabs(
  view: WorkbenchViewState,
  scope: WorkbenchScope,
  capabilities: ClientCapabilities,
): readonly WorkbenchStripTab[] {
  const editor = view.tabs.find((tab) => tabSlot(tab) === EDITOR_SLOT);
  const target = activeEditorFile(view) ?? editor;

  return view.tabs.flatMap((tab): WorkbenchStripTab[] => {
    if (!workbenchTabAvailable(scope, tab.kind, capabilities)) return [];

    if (tab.kind !== "file" && tab.kind !== "editor") return [tab];

    if (tab !== editor || target === undefined) return [];

    return [{ kind: "editor", id: EDITOR_SLOT, target: target.id }];
  });
}

export function activeWorkbenchTab(
  view: WorkbenchViewState,
  scope: WorkbenchScope,
  capabilities: ClientCapabilities,
): WorkbenchTab | null {
  const tabs = visibleTabs(view, scope, capabilities);

  return tabs.find((tab) => tab.id === view.active) ?? tabs[0] ?? null;
}

/** The tabs a main-area workbench keeps in its dock: every tab but the Editor's. */
export function dockTabs(
  view: WorkbenchViewState,
  scope: WorkbenchScope,
  capabilities: ClientCapabilities,
): readonly WorkbenchTab[] {
  return visibleTabs(view, scope, capabilities).filter((tab) => tabSlot(tab) !== EDITOR_SLOT);
}

/** The dock tab on show, or undefined when the dock is closed or has no tabs. */
export function shownDockTab(
  view: WorkbenchViewState,
  scope: WorkbenchScope,
  capabilities: ClientCapabilities,
): WorkbenchTab | undefined {
  if (!view.dock.open) return undefined;
  const tabs = dockTabs(view, scope, capabilities);

  return tabs.find((tab) => tab.id === view.dock.active) ?? tabs.at(-1);
}

export function shownWorkbenchTab(
  view: WorkbenchViewState,
  scope: WorkbenchScope,
  capabilities: ClientCapabilities,
): WorkbenchTab | null {
  if (!view.expanded || workbenchShowsChat(view.layout)) return null;

  return activeWorkbenchTab(view, scope, capabilities);
}

/** The tab on show: the workbench's own, or the dock's where the workbench is the window's main area and keeps the Editor on top. */
export function shownTab(
  view: WorkbenchViewState,
  scope: WorkbenchScope,
  capabilities: ClientCapabilities,
  main: boolean,
): WorkbenchTab | undefined {
  const shown = shownWorkbenchTab(view, scope, capabilities);

  if (shown === null) return undefined;

  return main ? shownDockTab(view, scope, capabilities) : shown;
}

interface RailLauncher {
  readonly kind: LaunchKind;
  readonly label: string;
  readonly icon: IconName;
}

interface RailModel {
  readonly changes: boolean;
  readonly openTabs: readonly WorkbenchTab[];
  readonly launchers: readonly RailLauncher[];
}

export function railModel(input: {
  readonly view: WorkbenchViewState;
  readonly scope: WorkbenchScope;
  readonly capabilities: ClientCapabilities;
  readonly repository: boolean;
}): RailModel {
  const openTabs = visibleTabs(input.view, input.scope, input.capabilities);
  const launchers = workbenchLaunchers(input.scope, input.capabilities);
  const changes = input.repository && launchers.includes("changes");

  return {
    changes,
    openTabs,
    launchers: launchers.flatMap((kind): RailLauncher[] => {
      const descriptor = WORKBENCH_KINDS[kind];

      if (kind === "changes" && changes) return [];

      if (descriptor.launch.policy !== "new" && openTabs.some((tab) => tab.kind === kind)) {
        return [];
      }

      return [{ kind, label: descriptor.label, icon: descriptor.icon }];
    }),
  };
}

interface TabPresentation {
  readonly label: string;
  readonly title: string | undefined;
}

export function tabPresentation(
  tab: WorkbenchTab,
  file: { readonly displayPath: string } | undefined,
  terminal: { readonly title: string; readonly cwd: string } | undefined,
): TabPresentation {
  return {
    label: terminal?.title ?? workbenchTabLabel(tab),
    title: file?.displayPath ?? (terminal?.cwd === "" ? undefined : terminal?.cwd),
  };
}
