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

/** What a diff opened from the Changes panel compares: HEAD with the index, or the index with the work tree. */
export type DiffScope = "staged" | "unstaged";

export type DocumentTab =
  | {
      readonly kind: "file";
      /** Relative to the folder, or absolute for a file outside it, which is only read. */
      readonly path: string;
      /** For a file outside the folder, the file in it that led there. */
      readonly from?: string | undefined;
      readonly line?: number;
      readonly preview?: boolean;
    }
  | {
      readonly kind: "diff";
      readonly path: string;
      readonly style: DiffStyle;
      /** Left out, the diff is of HEAD with the work tree. */
      readonly scope?: DiffScope;
      readonly preview?: boolean;
    };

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

export interface PaneTabs {
  readonly tabs: readonly Tab[];
  readonly activeKey: string | null;
  /** The tab that was in front before this one. */
  readonly lastKey?: string;
}

export type Pane = PaneNode<PaneTabs>;

export type SplitLayout = Layout<PaneTabs>;

export const MAX_PANES = 6;

const EMPTY: PaneTabs = { tabs: [], activeKey: null };

const NO_NEW_ID = (): string => "";

export function applyLayoutAction(
  layout: SplitLayout,
  action: LayoutAction<PaneTabs>,
  newId: () => string = NO_NEW_ID,
): SplitLayout {
  return reduceLayout(layout, action, { identify: () => undefined, newId, canPlace: () => true });
}

export function tabKey(
  tab:
    | (Pick<DocumentTab, "kind" | "path"> & { readonly scope?: DiffScope | undefined })
    | Pick<TerminalTab, "kind" | "id">,
): string {
  return tab.kind === "terminal" ? `terminal:${tab.id}` : `${tab.scope ?? tab.kind}:${tab.path}`;
}

/** A file's tab. The server of a file outside the folder is the one of the file the user came from. */
export function fileTab(
  path: string,
  options: {
    readonly line?: number | undefined;
    readonly preview?: boolean | undefined;
    readonly from?: string | undefined;
  },
  front: Tab | undefined,
): DocumentTab {
  const from = options.from ?? (front?.kind === "file" ? (front.from ?? front.path) : undefined);

  return {
    kind: "file",
    path,
    ...(path.startsWith("/") ? { from } : {}),
    ...(options.line === undefined ? {} : { line: options.line }),
    ...(options.preview === true ? { preview: true } : {}),
  };
}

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
  const before = findPane(layout, paneId)?.content;
  const left = before?.activeKey ?? undefined;
  const lastKey = left === undefined || left === content.activeKey ? before?.lastKey : left;

  return applyLayoutAction(layout, {
    kind: "replace",
    pane: paneId,
    content: { tabs: content.tabs, activeKey: content.activeKey, ...(lastKey && { lastKey }) },
  });
}

function recentPanes(layout: SplitLayout): readonly Pane[] {
  return layout.focus.flatMap((id) => findPane(layout, id) ?? []);
}

/** Where a file opens: the pane used last that isn't only for terminals. */
export function documentPane(layout: SplitLayout): Pane {
  return (
    recentPanes(layout).find(
      ({ content: { tabs } }) => tabs.length === 0 || tabs.some((tab) => tab.kind !== "terminal"),
    ) ?? focusedPane(layout)
  );
}

/** The document in front, also while a terminal has the focus. */
export function frontDocument(layout: SplitLayout): DocumentTab | undefined {
  const panes = recentPanes(layout);

  for (const pane of panes) {
    const tab = activeTab(pane);

    if (tab !== undefined && tab.kind !== "terminal") return tab;
  }

  return panes
    .flatMap((pane) => pane.content.tabs)
    .findLast((tab): tab is DocumentTab => tab.kind !== "terminal");
}

export function stepTab(layout: SplitLayout, step: 1 | -1 | "last"): SplitLayout {
  const pane = focusedPane(layout);
  const { tabs, activeKey, lastKey } = pane.content;
  const at = tabs.findIndex((tab) => tabKey(tab) === activeKey);
  const next =
    step === "last"
      ? (tabs.find((tab) => tabKey(tab) === lastKey) ?? tabs[(at + 1) % tabs.length])
      : tabs[(at + step + tabs.length) % tabs.length];

  return next === undefined ? layout : activateTab(layout, pane.id, tabKey(next));
}

/** The end of a file's folder that tells it from another tab with the same name. */
export function tabFolder(tab: Tab, tabs: readonly Tab[]): string | undefined {
  if (tab.kind === "terminal") return undefined;
  const folders = (path: string): readonly string[] => path.split("/").slice(0, -1);
  const own = folders(tab.path);
  const others = tabs.flatMap((other) =>
    other.kind === "terminal" || other.path === tab.path || tabTitle(other) !== tabTitle(tab)
      ? []
      : [folders(other.path)],
  );

  if (others.length === 0) return undefined;
  const end = (parts: readonly string[], length: number): string =>
    parts.slice(Math.max(0, parts.length - length)).join("/");
  const deepest = Math.max(own.length, ...others.map((parts) => parts.length));
  let length = 1;

  while (length < deepest && others.some((parts) => end(parts, length) === end(own, length))) {
    length += 1;
  }

  return own.length === 0 ? "./" : end(own, length);
}

function setTabsFocused(layout: SplitLayout, paneId: string, content: PaneTabs): SplitLayout {
  return applyLayoutAction(setTabs(layout, paneId, content), { kind: "focus", pane: paneId });
}

function previews(tab: Tab): boolean {
  return tab.kind !== "terminal" && tab.preview === true;
}

function asPermanent(tab: Tab): Tab {
  if (tab.kind === "terminal" || tab.preview !== true) return tab;

  const { preview: _, ...permanent } = tab;

  return permanent;
}

export function openTab(layout: SplitLayout, tab: Tab, paneId?: string): SplitLayout {
  const target =
    (paneId === undefined ? undefined : findPane(layout, paneId)) ??
    (tab.kind === "terminal" ? focusedPane(layout) : documentPane(layout));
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

export function dismissTab(layout: SplitLayout, paneId: string, key: string): SplitLayout {
  return key.startsWith("terminal:")
    ? detachTab(layout, paneId, key)
    : closeTab(layout, paneId, key);
}

export function dismissTabs(
  layout: SplitLayout,
  paneId: string,
  keys: readonly string[],
): SplitLayout {
  return keys.reduce((next, key) => dismissTab(next, paneId, key), layout);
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

export function hideTerminals(layout: SplitLayout): SplitLayout {
  return listPanes(layout.root).reduce(
    (next, pane) =>
      pane.content.tabs
        .filter((tab) => tab.kind === "terminal")
        .reduce((inner, tab) => detachTab(inner, pane.id, tabKey(tab)), next),
    layout,
  );
}

export interface PutAway {
  readonly shown: SplitLayout;
  readonly hidden: SplitLayout;
}

function sameTree(left: SplitLayout["root"], right: SplitLayout["root"]): boolean {
  if (left.id !== right.id || left.kind !== right.kind) return false;
  if (left.kind !== "split" || right.kind !== "split") return true;

  return (
    left.children.length === right.children.length &&
    left.children.every((child, index) => {
      const other = right.children[index];

      return other !== undefined && sameTree(child.node, other.node);
    })
  );
}

/** Brings terminals back to the panes they were put away from, or together where the panes changed since. */
export function restoreTerminals(
  layout: SplitLayout,
  terminals: readonly TerminalTab[],
  away: PutAway | undefined,
  newId: () => string,
): SplitLayout {
  if (away === undefined || !sameTree(layout.root, away.hidden.root)) {
    return showTerminals(layout, terminals, newId);
  }
  const back = listPanes(away.shown.root).reduce((next, pane) => {
    const now = findPane(layout, pane.id)?.content;
    const kept = pane.content.tabs.flatMap((tab) =>
      tab.kind === "terminal" ? terminals.filter(({ id }) => id === tab.id) : [],
    );
    const tabs = [...(now?.tabs ?? []), ...kept];
    const front = pane.content.activeKey;

    return setTabs(next, pane.id, {
      tabs,
      activeKey: kept.some((tab) => tabKey(tab) === front) ? front : (now?.activeKey ?? null),
    });
  }, away.shown);
  const home = recentPanes(back).find((pane) => activeTab(pane)?.kind === "terminal");

  return home === undefined
    ? showTerminals(layout, terminals, newId)
    : applyLayoutAction(back, { kind: "focus", pane: home.id });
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
