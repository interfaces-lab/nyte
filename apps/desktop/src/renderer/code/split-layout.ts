import {
  createLayout as createTree,
  findPane,
  focusedPane,
  listPanes,
  reduceLayout,
} from "../layout/tree.ts";
import type { Edge, Layout, LayoutAction, PaneNode } from "../layout/tree.ts";
import { baseName } from "./format.ts";

export type SplitDirection = "right" | "down";

export { findPane, focusedPane, listPanes };

export type DiffStyle = "unified" | "split";

export type DocumentTab =
  | {
      readonly kind: "file";
      readonly path: string;
      readonly line?: number;
      readonly preview?: boolean;
    }
  | {
      readonly kind: "diff";
      readonly path: string;
      readonly style: DiffStyle;
      readonly preview?: boolean;
    };

/** A shell in a tab. It lives in its window: it moves between panes, not between windows. */
export interface TerminalTab {
  readonly kind: "terminal";
  readonly id: string;
  readonly title: string;
}

export type Tab = DocumentTab | TerminalTab;

export interface TabTransfer {
  readonly folder: string;
  readonly tab: DocumentTab;
}

/** What an editor pane holds: its open files, diffs and terminals, and the one that shows. */
export interface PaneTabs {
  readonly tabs: readonly Tab[];
  readonly activeKey: string | null;
}

export type Pane = PaneNode<PaneTabs>;

/** The editor's panes, on the pane tree every layout in the app shares. */
export type SplitLayout = Layout<PaneTabs>;

export const MAX_PANES = 6;

const EMPTY: PaneTabs = { tabs: [], activeKey: null };

const NO_NEW_ID = (): string => "";

/** Applies a tree action. Only one that makes a split, an open or a move beside a pane, needs `newId`. */
export function applyLayoutAction(
  layout: SplitLayout,
  action: LayoutAction<PaneTabs>,
  newId: () => string = NO_NEW_ID,
): SplitLayout {
  return reduceLayout(layout, action, { identify: () => undefined, newId, canPlace: () => true });
}

export function tabKey(
  tab: Pick<DocumentTab, "kind" | "path"> | Pick<TerminalTab, "kind" | "id">,
): string {
  return tab.kind === "terminal" ? `terminal:${tab.id}` : `${tab.kind}:${tab.path}`;
}

/** The tab's name on its strip: the file's name, or the terminal's title. */
export function tabTitle(tab: Tab): string {
  return tab.kind === "terminal" ? tab.title : baseName(tab.path);
}

export function terminalTabs(layout: SplitLayout): readonly TerminalTab[] {
  return listPanes(layout.root).flatMap((pane) =>
    pane.content.tabs.filter((tab) => tab.kind === "terminal"),
  );
}

export function createLayout(newId: () => string): SplitLayout {
  return createTree(EMPTY, newId());
}

export function totalTabCount(layout: SplitLayout): number {
  return listPanes(layout.root).reduce((sum, pane) => sum + pane.content.tabs.length, 0);
}

export function activeTab(pane: Pane): Tab | undefined {
  const { tabs, activeKey } = pane.content;

  if (activeKey === null) return undefined;

  return tabs.find((tab) => tabKey(tab) === activeKey);
}

function setTabs(layout: SplitLayout, paneId: string, content: PaneTabs): SplitLayout {
  return applyLayoutAction(layout, { kind: "replace", pane: paneId, content });
}

function setTabsFocused(layout: SplitLayout, paneId: string, content: PaneTabs): SplitLayout {
  return applyLayoutAction(setTabs(layout, paneId, content), { kind: "focus", pane: paneId });
}

function previews(tab: Tab): boolean {
  return tab.kind !== "terminal" && tab.preview === true;
}

function asPermanent(tab: Tab): Tab {
  if (tab.kind === "terminal" || tab.preview !== true) return tab;

  return tab.kind === "file"
    ? tab.line === undefined
      ? { kind: "file", path: tab.path }
      : { kind: "file", path: tab.path, line: tab.line }
    : { kind: "diff", path: tab.path, style: tab.style };
}

export function openTab(layout: SplitLayout, tab: Tab, paneId?: string): SplitLayout {
  const target =
    (paneId === undefined ? undefined : findPane(layout, paneId)) ?? focusedPane(layout);
  const current = target.content.tabs;
  const key = tabKey(tab);
  const existingIndex = current.findIndex((existing) => tabKey(existing) === key);

  if (existingIndex !== -1) {
    const existing = current[existingIndex];
    const stayPreview = existing !== undefined && previews(existing) && previews(tab);
    const nextTab = stayPreview ? tab : asPermanent(tab);
    const tabs = current.map((item, index) => (index === existingIndex ? nextTab : item));

    return setTabsFocused(layout, target.id, { tabs, activeKey: key });
  }

  const normalized = previews(tab) ? tab : asPermanent(tab);

  if (previews(normalized)) {
    const previewIndex = current.findIndex(previews);

    if (previewIndex !== -1) {
      const tabs = current.map((item, index) => (index === previewIndex ? normalized : item));

      return setTabsFocused(layout, target.id, { tabs, activeKey: key });
    }
  }

  return setTabsFocused(layout, target.id, { tabs: [...current, normalized], activeKey: key });
}

export function pinTab(layout: SplitLayout, paneId: string, key: string): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined) return layout;
  const target = pane.content.tabs.find((tab) => tabKey(tab) === key);

  if (target === undefined || !previews(target)) return layout;
  const tabs = pane.content.tabs.map((tab) => (tabKey(tab) === key ? asPermanent(tab) : tab));

  return setTabs(layout, paneId, { ...pane.content, tabs });
}

export function activateTab(layout: SplitLayout, paneId: string, key: string): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined || !pane.content.tabs.some((tab) => tabKey(tab) === key)) return layout;

  return setTabsFocused(layout, paneId, { ...pane.content, activeKey: key });
}

export function setTabDiffStyle(
  layout: SplitLayout,
  paneId: string,
  key: string,
  style: DiffStyle,
): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined) return layout;
  const tabs = pane.content.tabs.map((tab) =>
    tabKey(tab) === key && tab.kind === "diff" ? { ...tab, style } : tab,
  );

  return setTabs(layout, paneId, { ...pane.content, tabs });
}

export function closeTab(layout: SplitLayout, paneId: string, key: string): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined) return layout;
  const index = pane.content.tabs.findIndex((tab) => tabKey(tab) === key);

  if (index === -1) return layout;
  const tabs = pane.content.tabs.filter((tab) => tabKey(tab) !== key);
  const fallback = tabs[index] ?? tabs[index - 1];
  const activeKey =
    pane.content.activeKey !== key
      ? pane.content.activeKey
      : fallback === undefined
        ? null
        : tabKey(fallback);

  return setTabs(layout, paneId, { tabs, activeKey });
}

/** Closes a tab from its strip. A terminal's pane closes with its last tab; a file's stays, empty. */
export function dismissTab(layout: SplitLayout, paneId: string, key: string): SplitLayout {
  return key.startsWith("terminal:")
    ? detachTab(layout, paneId, key)
    : closeTab(layout, paneId, key);
}

export function insertTab(
  layout: SplitLayout,
  paneId: string,
  tab: Tab,
  beforeKey?: string,
): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined) return layout;
  const current = pane.content.tabs;
  const normalized = asPermanent(tab);
  const key = tabKey(normalized);
  const existingIndex = current.findIndex((item) => tabKey(item) === key);

  if (existingIndex !== -1 && beforeKey === key) {
    const tabs = current.map((item, idx) => (idx === existingIndex ? normalized : item));

    return setTabsFocused(layout, pane.id, { tabs, activeKey: key });
  }

  const without = current.filter((item) => tabKey(item) !== key);
  const insertIndex =
    beforeKey === undefined ? -1 : without.findIndex((item) => tabKey(item) === beforeKey);
  const tabs =
    insertIndex === -1
      ? [...without, normalized]
      : [...without.slice(0, insertIndex), normalized, ...without.slice(insertIndex)];

  return setTabsFocused(layout, pane.id, { tabs, activeKey: key });
}

export function detachTab(layout: SplitLayout, paneId: string, key: string): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined || !pane.content.tabs.some((tab) => tabKey(tab) === key)) return layout;
  const closed = closeTab(layout, paneId, key);
  const updated = findPane(closed, paneId);

  if (
    updated !== undefined &&
    updated.content.tabs.length === 0 &&
    listPanes(closed.root).length > 1
  ) {
    return closePane(closed, paneId);
  }

  return closed;
}

export function moveTab(
  layout: SplitLayout,
  fromPaneId: string,
  key: string,
  toPaneId: string,
  beforeKey?: string,
): SplitLayout {
  const fromPane = findPane(layout, fromPaneId);
  const tab = fromPane?.content.tabs.find((item) => tabKey(item) === key);
  const toPane = findPane(layout, toPaneId);

  if (fromPane === undefined || tab === undefined || toPane === undefined) return layout;
  if (fromPaneId === toPaneId) return insertTab(layout, toPaneId, tab, beforeKey);
  const inserted = insertTab(layout, toPaneId, tab, beforeKey);

  return detachTab(inserted, fromPaneId, key);
}

function openBeside(
  layout: SplitLayout,
  targetPaneId: string,
  edge: Edge,
  newId: () => string,
  seed: Tab | undefined,
): SplitLayout {
  const content: PaneTabs = seed === undefined ? EMPTY : { tabs: [seed], activeKey: tabKey(seed) };

  return applyLayoutAction(
    applyLayoutAction(layout, { kind: "zoom", pane: null }),
    { kind: "open", content, place: { kind: "beside", target: targetPaneId, edge } },
    newId,
  );
}

export function splitPaneAtEdge(
  layout: SplitLayout,
  targetPaneId: string,
  edge: Edge,
  newId: () => string,
  tab: Tab,
): SplitLayout {
  if (listPanes(layout.root).length >= MAX_PANES) {
    return insertTab(layout, targetPaneId, tab);
  }

  return openBeside(layout, targetPaneId, edge, newId, asPermanent(tab));
}

export function moveTabToSplit(
  layout: SplitLayout,
  fromPaneId: string,
  key: string,
  targetPaneId: string,
  edge: Edge,
  newId: () => string,
): SplitLayout {
  const fromPane = findPane(layout, fromPaneId);
  const tab = fromPane?.content.tabs.find((item) => tabKey(item) === key);
  const targetPane = findPane(layout, targetPaneId);

  if (fromPane === undefined || tab === undefined || targetPane === undefined) return layout;
  const only = fromPane.content.tabs.length <= 1;

  if (fromPaneId === targetPaneId && only) return layout;

  if (fromPaneId !== targetPaneId && only) {
    return applyLayoutAction(
      pinTab(layout, fromPaneId, key),
      { kind: "move", pane: fromPaneId, place: { kind: "beside", target: targetPaneId, edge } },
      newId,
    );
  }

  if (listPanes(layout.root).length >= MAX_PANES) {
    return fromPaneId === targetPaneId ? layout : moveTab(layout, fromPaneId, key, targetPaneId);
  }

  return closeTab(splitPaneAtEdge(layout, targetPaneId, edge, newId, tab), fromPaneId, key);
}

export function splitPane(
  layout: SplitLayout,
  paneId: string,
  direction: SplitDirection,
  newId: () => string,
  initialTab?: Tab,
): SplitLayout {
  if (listPanes(layout.root).length >= MAX_PANES) return layout;
  const source = findPane(layout, paneId);

  if (source === undefined) return layout;
  const shown = activeTab(source);
  const seed = initialTab ?? (shown?.kind === "terminal" ? undefined : shown);

  return openBeside(
    layout,
    paneId,
    direction === "right" ? "end" : "bottom",
    newId,
    seed === undefined ? undefined : asPermanent(seed),
  );
}

const TERMINAL_SHARE = 0.5;

/**
 * Shows terminals in a pane of their own along the layout's bottom edge, from where they drag to
 * any pane or edge. A layout already at its most panes takes them in the focused pane.
 */
export function showTerminals(
  layout: SplitLayout,
  tabs: readonly TerminalTab[],
  newId: () => string,
): SplitLayout {
  const last = tabs.at(-1);

  if (last === undefined) return layout;

  if (listPanes(layout.root).length >= MAX_PANES) {
    return tabs.reduce((next, tab) => insertTab(next, next.focus[0], tab), layout);
  }

  return applyLayoutAction(
    applyLayoutAction(layout, { kind: "zoom", pane: null }),
    {
      kind: "open",
      content: { tabs, activeKey: tabKey(last) },
      place: { kind: "beside", target: layout.root.id, edge: "bottom", size: TERMINAL_SHARE },
    },
    newId,
  );
}

/** Takes every terminal out of the layout; a pane that held nothing else closes. */
export function hideTerminals(layout: SplitLayout): SplitLayout {
  return listPanes(layout.root).reduce(
    (next, pane) =>
      pane.content.tabs
        .filter((tab) => tab.kind === "terminal")
        .reduce((inner, tab) => detachTab(inner, pane.id, tabKey(tab)), next),
    layout,
  );
}

export function renameTerminal(layout: SplitLayout, id: string, title: string): SplitLayout {
  const key = tabKey({ kind: "terminal", id });
  const pane = listPanes(layout.root).find((candidate) =>
    candidate.content.tabs.some((tab) => tabKey(tab) === key && tabTitle(tab) !== title),
  );

  if (pane === undefined) return layout;
  const tabs = pane.content.tabs.map((tab) =>
    tab.kind === "terminal" && tab.id === id ? { ...tab, title } : tab,
  );

  return setTabs(layout, pane.id, { ...pane.content, tabs });
}

export function closePane(layout: SplitLayout, paneId: string): SplitLayout {
  return applyLayoutAction(layout, { kind: "close", pane: paneId });
}

export function toggleZoomPane(layout: SplitLayout, paneId: string): SplitLayout {
  if (listPanes(layout.root).length <= 1) return layout;

  return applyLayoutAction(layout, { kind: "zoom", pane: layout.zoom === paneId ? null : paneId });
}

export function updateRenamedTabs(layout: SplitLayout, from: string, to: string): SplitLayout {
  const cleanFrom = from.endsWith("/") ? from.slice(0, -1) : from;
  const cleanTo = to.endsWith("/") ? to.slice(0, -1) : to;

  if (cleanFrom === cleanTo) return layout;
  const prefix = `${cleanFrom}/`;
  const renamePath = (path: string): string | null =>
    path === cleanFrom
      ? cleanTo
      : path.startsWith(prefix)
        ? `${cleanTo}${path.slice(cleanFrom.length)}`
        : null;

  return listPanes(layout.root).reduce((next, pane) => {
    let changed = false;
    let activeKey = pane.content.activeKey;
    const seen = new Set<string>();
    const tabs: Tab[] = [];

    for (const tab of pane.content.tabs) {
      const nextPath = tab.kind === "terminal" ? null : renamePath(tab.path);
      const updated =
        nextPath === null || tab.kind === "terminal" ? tab : { ...tab, path: nextPath };

      if (nextPath !== null) {
        changed = true;
        if (pane.content.activeKey === tabKey(tab)) activeKey = tabKey(updated);
      }
      const key = tabKey(updated);

      if (seen.has(key)) {
        changed = true;
        continue;
      }
      seen.add(key);
      tabs.push(updated);
    }

    return changed ? setTabs(next, pane.id, { tabs, activeKey }) : next;
  }, layout);
}
