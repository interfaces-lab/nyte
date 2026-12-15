export type SplitDirection = "right" | "down";

export type PaneDropEdge = "left" | "right" | "top" | "bottom";

export type DiffStyle = "unified" | "split";

export type Tab =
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

export interface TabTransfer {
  readonly folder: string;
  readonly tab: Tab;
}

export interface Pane {
  readonly kind: "pane";
  readonly id: string;
  readonly tabs: readonly Tab[];
  readonly activeKey: string | null;
}

export interface SplitChild {
  readonly node: LayoutNode;
  readonly weight: number;
}

export interface Split {
  readonly kind: "split";
  readonly id: string;
  readonly direction: SplitDirection;
  readonly children: readonly [SplitChild, SplitChild, ...SplitChild[]];
}

export type LayoutNode = Pane | Split;

export interface SplitLayout {
  readonly root: LayoutNode;
  readonly focusedId: string;
  readonly zoomedId: string | null;
}

export const MAX_PANES = 6;

export function tabKey(tab: Pick<Tab, "kind" | "path">): string {
  return `${tab.kind}:${tab.path}`;
}

export function createLayout(newId: () => string): SplitLayout {
  const id = newId();

  return {
    root: { kind: "pane", id, tabs: [], activeKey: null },
    focusedId: id,
    zoomedId: null,
  };
}

export function listPanes(node: LayoutNode): readonly Pane[] {
  return node.kind === "pane" ? [node] : node.children.flatMap((child) => listPanes(child.node));
}

export function totalTabCount(layout: SplitLayout): number {
  return listPanes(layout.root).reduce((sum, pane) => sum + pane.tabs.length, 0);
}

export function findPane(layout: SplitLayout, paneId: string): Pane | undefined {
  return listPanes(layout.root).find((pane) => pane.id === paneId);
}

export function focusedPane(layout: SplitLayout): Pane {
  return findPane(layout, layout.focusedId) ?? firstPane(layout.root);
}

export function activeTab(pane: Pane): Tab | undefined {
  if (pane.activeKey === null) return undefined;

  return pane.tabs.find((tab) => tabKey(tab) === pane.activeKey);
}

export function focusPane(layout: SplitLayout, paneId: string): SplitLayout {
  if (layout.focusedId === paneId || findPane(layout, paneId) === undefined) return layout;

  return { ...layout, focusedId: paneId };
}

function asPermanent(tab: Tab): Tab {
  if (tab.preview !== true) return tab;

  return tab.kind === "file"
    ? tab.line === undefined
      ? { kind: "file", path: tab.path }
      : { kind: "file", path: tab.path, line: tab.line }
    : { kind: "diff", path: tab.path, style: tab.style };
}

export function openTab(layout: SplitLayout, tab: Tab, paneId?: string): SplitLayout {
  const target =
    (paneId === undefined ? undefined : findPane(layout, paneId)) ?? focusedPane(layout);
  const key = tabKey(tab);
  const existingIndex = target.tabs.findIndex((existing) => tabKey(existing) === key);

  if (existingIndex !== -1) {
    const existing = target.tabs[existingIndex];
    const stayPreview = existing?.preview === true && tab.preview === true;
    const nextTab = stayPreview ? { ...tab, preview: true } : asPermanent(tab);
    const tabs = target.tabs.map((item, index) => (index === existingIndex ? nextTab : item));

    return replacePane({ ...layout, focusedId: target.id }, { ...target, tabs, activeKey: key });
  }

  const normalized = tab.preview === true ? tab : asPermanent(tab);

  if (normalized.preview === true) {
    const previewIndex = target.tabs.findIndex((existing) => existing.preview === true);

    if (previewIndex !== -1) {
      const tabs = target.tabs.map((item, index) => (index === previewIndex ? normalized : item));

      return replacePane({ ...layout, focusedId: target.id }, { ...target, tabs, activeKey: key });
    }
  }

  const tabs = [...target.tabs, normalized];

  return replacePane({ ...layout, focusedId: target.id }, { ...target, tabs, activeKey: key });
}

export function pinTab(layout: SplitLayout, paneId: string, key: string): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined) return layout;
  const target = pane.tabs.find((tab) => tabKey(tab) === key);

  if (target?.preview !== true) return layout;
  const tabs = pane.tabs.map((tab) => (tabKey(tab) === key ? asPermanent(tab) : tab));

  return replacePane(layout, { ...pane, tabs });
}

export function activateTab(layout: SplitLayout, paneId: string, key: string): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined || !pane.tabs.some((tab) => tabKey(tab) === key)) return layout;

  return replacePane({ ...layout, focusedId: paneId }, { ...pane, activeKey: key });
}

export function setTabDiffStyle(
  layout: SplitLayout,
  paneId: string,
  key: string,
  style: DiffStyle,
): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined) return layout;
  const tabs = pane.tabs.map((tab) =>
    tabKey(tab) === key && tab.kind === "diff" ? { ...tab, style } : tab,
  );

  return replacePane(layout, { ...pane, tabs });
}

export function closeTab(layout: SplitLayout, paneId: string, key: string): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined) return layout;
  const index = pane.tabs.findIndex((tab) => tabKey(tab) === key);

  if (index === -1) return layout;
  const tabs = pane.tabs.filter((tab) => tabKey(tab) !== key);
  const fallback = tabs[index] ?? tabs[index - 1];
  const nextActive =
    pane.activeKey !== key ? pane.activeKey : fallback === undefined ? null : tabKey(fallback);

  return replacePane(layout, { ...pane, tabs, activeKey: nextActive });
}

export function insertTab(
  layout: SplitLayout,
  paneId: string,
  tab: Tab,
  beforeKey?: string,
): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined) return layout;
  const normalized = asPermanent(tab);
  const key = tabKey(normalized);
  const existingIndex = pane.tabs.findIndex((item) => tabKey(item) === key);

  if (existingIndex !== -1 && beforeKey === key) {
    const tabs = pane.tabs.map((item, idx) => (idx === existingIndex ? normalized : item));

    return replacePane({ ...layout, focusedId: pane.id }, { ...pane, tabs, activeKey: key });
  }

  const without = pane.tabs.filter((item) => tabKey(item) !== key);
  const insertIndex =
    beforeKey === undefined ? -1 : without.findIndex((item) => tabKey(item) === beforeKey);
  const tabs =
    insertIndex === -1
      ? [...without, normalized]
      : [...without.slice(0, insertIndex), normalized, ...without.slice(insertIndex)];

  return replacePane({ ...layout, focusedId: pane.id }, { ...pane, tabs, activeKey: key });
}

export function detachTab(layout: SplitLayout, paneId: string, key: string): SplitLayout {
  const pane = findPane(layout, paneId);

  if (pane === undefined || !pane.tabs.some((tab) => tabKey(tab) === key)) return layout;
  const closed = closeTab(layout, paneId, key);
  const updated = findPane(closed, paneId);

  if (updated !== undefined && updated.tabs.length === 0 && listPanes(closed.root).length > 1) {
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
  const tab = fromPane?.tabs.find((item) => tabKey(item) === key);
  const toPane = findPane(layout, toPaneId);

  if (fromPane === undefined || tab === undefined || toPane === undefined) return layout;
  if (fromPaneId === toPaneId) return insertTab(layout, toPaneId, tab, beforeKey);
  const inserted = insertTab(layout, toPaneId, tab, beforeKey);

  return detachTab(inserted, fromPaneId, key);
}

export function splitPaneAtEdge(
  layout: SplitLayout,
  targetPaneId: string,
  edge: PaneDropEdge,
  newId: () => string,
  tab: Tab,
): SplitLayout {
  if (listPanes(layout.root).length >= MAX_PANES) {
    return insertTab(layout, targetPaneId, tab);
  }
  const target = findPane(layout, targetPaneId);

  if (target === undefined) return layout;
  const seed = asPermanent(tab);
  const created: Pane = {
    kind: "pane",
    id: newId(),
    tabs: [seed],
    activeKey: tabKey(seed),
  };
  const direction: SplitDirection = edge === "left" || edge === "right" ? "right" : "down";
  const place: "before" | "after" = edge === "left" || edge === "top" ? "before" : "after";
  const root = insertSplit(layout.root, targetPaneId, created, direction, newId, place);

  return { root, focusedId: created.id, zoomedId: null };
}

export function moveTabToSplit(
  layout: SplitLayout,
  fromPaneId: string,
  key: string,
  targetPaneId: string,
  edge: PaneDropEdge,
  newId: () => string,
): SplitLayout {
  const fromPane = findPane(layout, fromPaneId);
  const tab = fromPane?.tabs.find((item) => tabKey(item) === key);
  const targetPane = findPane(layout, targetPaneId);

  if (fromPane === undefined || tab === undefined || targetPane === undefined) return layout;
  if (fromPaneId === targetPaneId && fromPane.tabs.length <= 1) return layout;

  if (fromPaneId !== targetPaneId && fromPane.tabs.length === 1) {
    const detached = detachTab(layout, fromPaneId, key);

    return splitPaneAtEdge(detached, targetPaneId, edge, newId, tab);
  }

  if (listPanes(layout.root).length >= MAX_PANES) {
    return fromPaneId === targetPaneId ? layout : moveTab(layout, fromPaneId, key, targetPaneId);
  }

  const split = splitPaneAtEdge(layout, targetPaneId, edge, newId, tab);

  return closeTab(split, fromPaneId, key);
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
  const rawSeed = initialTab ?? activeTab(source);
  const seed = rawSeed === undefined ? undefined : asPermanent(rawSeed);
  const created: Pane = {
    kind: "pane",
    id: newId(),
    tabs: seed === undefined ? [] : [seed],
    activeKey: seed === undefined ? null : tabKey(seed),
  };

  const root = insertSplit(layout.root, paneId, created, direction, newId);

  return { root, focusedId: created.id, zoomedId: null };
}

export function closePane(layout: SplitLayout, paneId: string): SplitLayout {
  if (listPanes(layout.root).length <= 1) return layout;
  const nextRoot = removePane(layout.root, paneId);

  if (nextRoot === undefined) return layout;
  const panes = listPanes(nextRoot);
  const focusedId =
    layout.focusedId === paneId || !panes.some((pane) => pane.id === layout.focusedId)
      ? (panes[0]?.id ?? firstPane(nextRoot).id)
      : layout.focusedId;
  const zoomedId = panes.length <= 1 || layout.zoomedId === paneId ? null : layout.zoomedId;

  return { root: nextRoot, focusedId, zoomedId };
}

export function toggleZoomPane(layout: SplitLayout, paneId: string): SplitLayout {
  if (listPanes(layout.root).length <= 1 || findPane(layout, paneId) === undefined) {
    return layout;
  }

  return {
    ...layout,
    focusedId: paneId,
    zoomedId: layout.zoomedId === paneId ? null : paneId,
  };
}

export function resizeSplit(
  layout: SplitLayout,
  splitId: string,
  weights: readonly number[],
): SplitLayout {
  const root = mapSplit(layout.root, splitId, (split) => {
    if (weights.length !== split.children.length) return split;
    const children = split.children.map((child, index) => ({
      node: child.node,
      weight: Math.max(0.15, weights[index] ?? child.weight),
    }));
    const valid = atLeastTwo(children);

    return valid === undefined ? split : { ...split, children: valid };
  });

  return root === layout.root ? layout : { ...layout, root };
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

  const rewrite = (node: LayoutNode): LayoutNode => {
    if (node.kind === "split") return mapChildren(node, rewrite);
    let changed = false;
    let nextActiveKey = node.activeKey;
    const seen = new Set<string>();
    const nextTabs: Tab[] = [];

    for (const tab of node.tabs) {
      const nextPath = renamePath(tab.path);
      const updated = nextPath === null ? tab : { ...tab, path: nextPath };

      if (nextPath !== null) {
        changed = true;
        if (node.activeKey === tabKey(tab)) nextActiveKey = tabKey(updated);
      }
      const key = tabKey(updated);

      if (seen.has(key)) {
        changed = true;
        continue;
      }
      seen.add(key);
      nextTabs.push(updated);
    }

    return changed ? { ...node, tabs: nextTabs, activeKey: nextActiveKey } : node;
  };

  const root = rewrite(layout.root);

  return root === layout.root ? layout : { ...layout, root };
}

function firstPane(node: LayoutNode): Pane {
  return node.kind === "pane" ? node : firstPane(node.children[0].node);
}

function replacePane(layout: SplitLayout, pane: Pane): SplitLayout {
  const root = mapPane(layout.root, pane);

  return root === layout.root ? layout : { ...layout, root };
}

function mapPane(node: LayoutNode, pane: Pane): LayoutNode {
  if (node.kind === "pane") return node.id === pane.id ? pane : node;

  return mapChildren(node, (child) => mapPane(child, pane));
}

function mapSplit(node: LayoutNode, splitId: string, update: (split: Split) => Split): LayoutNode {
  if (node.kind === "pane") return node;
  if (node.id === splitId) return update(node);

  return mapChildren(node, (child) => mapSplit(child, splitId, update));
}

function insertSplit(
  node: LayoutNode,
  targetId: string,
  created: Pane,
  direction: SplitDirection,
  newId: () => string,
  place: "before" | "after" = "after",
): LayoutNode {
  if (node.kind === "pane") {
    if (node.id !== targetId) return node;

    return {
      kind: "split",
      id: newId(),
      direction,
      children:
        place === "before"
          ? [
              { node: created, weight: 1 },
              { node, weight: 1 },
            ]
          : [
              { node, weight: 1 },
              { node: created, weight: 1 },
            ],
    };
  }

  const index = node.children.findIndex(
    (child) => child.node.kind === "pane" && child.node.id === targetId,
  );
  const existing = node.children[index];

  if (node.direction === direction && existing !== undefined) {
    const half = existing.weight / 2;
    const pair: readonly SplitChild[] =
      place === "before"
        ? [
            { node: created, weight: half },
            { node: existing.node, weight: half },
          ]
        : [
            { node: existing.node, weight: half },
            { node: created, weight: half },
          ];
    const children = atLeastTwo([
      ...node.children.slice(0, index),
      ...pair,
      ...node.children.slice(index + 1),
    ]);

    return children === undefined ? node : { ...node, children };
  }

  return mapChildren(node, (child) =>
    insertSplit(child, targetId, created, direction, newId, place),
  );
}

function removePane(node: LayoutNode, paneId: string): LayoutNode | undefined {
  if (node.kind === "pane") return node.id === paneId ? undefined : node;

  const kept = node.children.flatMap((child): SplitChild[] => {
    const next = removePane(child.node, paneId);

    return next === undefined ? [] : [{ node: next, weight: child.weight }];
  });

  if (kept.length === 0) return undefined;
  if (kept.length === 1) return kept[0]?.node;
  const flattened = flatten(node.direction, kept);
  const children = atLeastTwo(flattened);

  return children === undefined ? undefined : { ...node, children };
}

function flatten(
  direction: SplitDirection,
  children: readonly SplitChild[],
): readonly SplitChild[] {
  return children.flatMap((child): SplitChild[] => {
    if (child.node.kind !== "split" || child.node.direction !== direction) return [child];
    const total = child.node.children.reduce((sum, item) => sum + item.weight, 0);

    return child.node.children.map((item) => ({
      node: item.node,
      weight: total > 0 ? (item.weight / total) * child.weight : item.weight,
    }));
  });
}

function mapChildren(split: Split, update: (child: LayoutNode) => LayoutNode): Split {
  let changed = false;
  const children = split.children.map((child) => {
    const next = update(child.node);

    if (next !== child.node) changed = true;

    return next === child.node ? child : { node: next, weight: child.weight };
  });

  if (!changed) return split;
  const valid = atLeastTwo(children);

  return valid === undefined ? split : { ...split, children: valid };
}

function atLeastTwo(
  children: readonly SplitChild[],
): readonly [SplitChild, SplitChild, ...SplitChild[]] | undefined {
  const first = children[0];
  const second = children[1];

  return first === undefined || second === undefined
    ? undefined
    : [first, second, ...children.slice(2)];
}
