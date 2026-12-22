import { findGroup, focusedPane, listGroups, reduceLayout } from "../layout/tree.ts";
import type { GroupNode, Layout, LayoutAction, LayoutNode, LayoutRules } from "../layout/tree.ts";
import type { PaneMetrics } from "../layout/geometry.ts";
import { activeEditorFile, EDITOR_SLOT, tabSlot } from "./model.ts";
import type {
  WorkbenchTab,
  WorkbenchTabId,
  WorkbenchTabKind,
  WorkbenchViewState,
} from "./model.ts";

const MAX_GROUPS = 4;

export const WORKBENCH_METRICS: PaneMetrics = {
  gap: 1,
  min: { width: 240, height: 120 },
};

const WORKBENCH_RULES: LayoutRules<string> = {
  identify: (content) => content,
  newId: () => `node-${crypto.randomUUID()}`,
  canPlace: ({ source, place, root }) => {
    if (place.kind === "into") return true;
    const own = findGroup(root, source.id);
    const alone = own !== undefined && own.kind === "pane";

    return listGroups(root).length + (alone ? 0 : 1) <= MAX_GROUPS;
  },
};

function slotKind(
  tabs: readonly WorkbenchTab[],
  slot: string,
): Exclude<WorkbenchTabKind, "file"> | undefined {
  const kind = tabs.find((tab) => tabSlot(tab) === slot)?.kind;

  return kind === "file" ? "editor" : kind;
}

export function slotTab(view: WorkbenchViewState, slot: string): WorkbenchTabId | undefined {
  if (slot !== EDITOR_SLOT) return view.tabs.some((tab) => tab.id === slot) ? slot : undefined;

  return activeEditorFile(view)?.id ?? view.tabs.find((tab) => tab.kind === "editor")?.id;
}

export function primaryGroup(layout: Layout<string>): GroupNode<string> | undefined {
  return listGroups(layout.root)[0];
}

export function groupSlots(group: GroupNode<string>): readonly string[] {
  return group.kind === "pane" ? [group.id] : group.panes.map((pane) => pane.id);
}

export function runLayout(layout: Layout<string>, action: LayoutAction<string>): Layout<string> {
  return reduceLayout(layout, action, WORKBENCH_RULES);
}

export function addGroup(
  layout: Layout<string>,
  tabs: readonly WorkbenchTab[],
  tab: WorkbenchTab,
): GroupNode<string> | undefined {
  const slot = tabSlot(tab);
  const kind = tab.kind === "file" ? "editor" : tab.kind;
  const kin = layout.focus.find((id) => id !== slot && slotKind(tabs, id) === kind);

  return findGroup(layout.root, kin ?? focusedPane(layout).id);
}

export function foldedGroups(layout: Layout<string>): readonly GroupNode<string>[] {
  const walk = (node: LayoutNode<string>, folded: boolean): readonly GroupNode<string>[] =>
    node.kind === "split"
      ? node.children.flatMap((child) => walk(child.node, folded || child.collapsed === true))
      : folded
        ? [node]
        : [];

  return walk(layout.root, false);
}
