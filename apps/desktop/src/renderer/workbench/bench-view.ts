import type { Bench, BenchTab, DeskLayout } from "../layout/desk.ts";
import { findGroup, firstPane, listPanes, shownPane } from "../layout/tree.ts";
import type { Layout, LayoutNode, PaneNode } from "../layout/tree.ts";
import { readTab } from "./kinds.ts";
import { EDITOR_SLOT, tabSlot } from "./model.ts";
import type { WorkbenchTab, WorkbenchTabId, WorkbenchViewState } from "./model.ts";
import { DEFAULT_WIDTH } from "./width.ts";
import type { WorkbenchWidth } from "./width.ts";

export interface ChangesPresentation {
  readonly selectedPath: string | null;
  readonly pathRevealRevision: number;
  readonly scrollTop: number;
}

export interface WorkbenchPresentation {
  readonly active: WorkbenchTabId | null;
  readonly expanded: boolean;
  readonly maximized: boolean;
  readonly width: WorkbenchWidth;
  readonly sidebars: readonly string[];
  readonly file: WorkbenchTabId | null;
  readonly focus: readonly string[];
  readonly changes: ReadonlyMap<WorkbenchTabId, ChangesPresentation>;
}

export const DEFAULT_PRESENTATION: WorkbenchPresentation = Object.freeze({
  active: null,
  expanded: false,
  maximized: false,
  width: DEFAULT_WIDTH,
  sidebars: Object.freeze([]),
  file: null,
  focus: Object.freeze([]),
  changes: new Map(),
});

export const UNREVEALED: ChangesPresentation = Object.freeze({
  selectedPath: null,
  pathRevealRevision: 0,
  scrollTop: 0,
});

function viewTab(
  stored: BenchTab,
  changes: ReadonlyMap<WorkbenchTabId, ChangesPresentation>,
): WorkbenchTab {
  const tab = readTab(stored);
  const shown = tab.kind === "changes" ? changes.get(tab.id) : undefined;

  return shown === undefined ? tab : { ...tab, ...shown };
}

function slotPane(pane: PaneNode<string>): PaneNode<string> {
  return pane.id === pane.content
    ? pane
    : { kind: "pane", id: pane.content, content: pane.content };
}

function slotNode(node: LayoutNode<string>): LayoutNode<string> {
  if (node.kind === "pane") return slotPane(node);

  if (node.kind === "stack") {
    const [first, second, ...rest] = node.panes.map(slotPane);
    const shown = node.panes.find((pane) => pane.id === node.active) ?? first;

    return { ...node, panes: [first, second, ...rest], active: shown.content };
  }

  const [first, second, ...rest] = node.children.map((child) => ({
    ...child,
    node: slotNode(child.node),
  }));

  return { ...node, children: [first, second, ...rest] };
}

export function deskPane(bench: Bench | undefined, slot: string): string | undefined {
  const root = bench?.layout?.root;

  return root === undefined ? undefined : listPanes(root).find((pane) => pane.content === slot)?.id;
}

export function deskNode(bench: Bench | undefined, id: string): string {
  return deskPane(bench, id) ?? id;
}

function editorTab(
  tabs: readonly WorkbenchTab[],
  preferred: readonly (WorkbenchTabId | null)[],
): WorkbenchTabId | undefined {
  const files = tabs.filter((tab) => tab.kind === "file");

  for (const id of preferred) {
    const file = files.find((tab) => tab.id === id);

    if (file !== undefined) return file.id;
  }

  return files[0]?.id ?? tabs.find((tab) => tab.kind === "editor")?.id;
}

function viewLayout(
  layout: DeskLayout<string>,
  focus: readonly string[],
): {
  readonly root: LayoutNode<string>;
  readonly zoom: string | null;
  readonly slots: readonly string[];
} {
  const root = slotNode(layout.root);
  const slots = listPanes(root).map((pane) => pane.id);
  const zoomed = listPanes(layout.root).find((pane) => pane.id === layout.zoom)?.content ?? null;

  const ordered = [...new Set([...focus, ...slots])].filter((slot) => slots.includes(slot));

  return { root, zoom: zoomed, slots: ordered };
}

export function benchView(
  bench: Bench | undefined,
  presentation: WorkbenchPresentation,
): WorkbenchViewState {
  const tabs = (bench?.tabs ?? []).map((tab) => viewTab(tab, presentation.changes));
  const held = tabs.find((tab) => tab.id === presentation.active);
  const files = tabs.filter((tab) => tab.kind === "file");
  const file = files.some((tab) => tab.id === presentation.file)
    ? presentation.file
    : (files[0]?.id ?? null);

  const base = {
    tabs,
    expanded: presentation.expanded,
    width: presentation.width,
    maximized: presentation.maximized,
    file,
  };

  if (bench?.layout === undefined) {
    return {
      ...base,
      active: held?.id ?? null,
      sidebars: [],
      layout: null,
      expanded: presentation.expanded && (held !== undefined || presentation.active === null),
    };
  }

  const { root, zoom, slots } = viewLayout(bench.layout, presentation.focus);
  const wanted = held === undefined ? slots[0] : tabSlot(held);
  const group = wanted === undefined ? undefined : findGroup(root, wanted);
  const shown = group === undefined ? wanted : shownPane(group).id;

  const active =
    held !== undefined && tabSlot(held) === shown
      ? held.id
      : shown === EDITOR_SLOT
        ? editorTab(tabs, [presentation.active, file])
        : tabs.find((tab) => tab.id === shown)?.id;

  const activeTab = tabs.find((tab) => tab.id === active);
  const head = activeTab === undefined ? undefined : tabSlot(activeTab);
  const ordered = head === undefined ? slots : [head, ...slots.filter((slot) => slot !== head)];
  const [first = firstPane(root).id, ...rest] = ordered;

  return {
    ...base,
    active: active ?? null,
    file: activeTab?.kind === "file" ? activeTab.id : file,
    expanded: presentation.expanded && (active !== undefined || presentation.active === null),
    sidebars: presentation.sidebars.filter((slot) => slots.includes(slot)),
    layout: { root, zoom, focus: [first, ...rest] } satisfies Layout<string>,
  };
}
