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

/** The most groups the workbench's body splits into. */
export const MAX_GROUPS = 4;

/** How the workbench body lays out its groups. */
export const WORKBENCH_METRICS: PaneMetrics = {
  gap: 1,
  min: { width: 240, height: 120 },
};

/**
 * The rules of the workbench's pane tree: each slot shows once, and a place that would add a group
 * past `MAX_GROUPS` is refused.
 */
export const WORKBENCH_RULES: LayoutRules<string> = {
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

/** The tab a slot activates: the Editor's file it shows, or the tab itself. */
export function slotTab(view: WorkbenchViewState, slot: string): WorkbenchTabId | undefined {
  if (slot !== EDITOR_SLOT) return view.tabs.some((tab) => tab.id === slot) ? slot : undefined;

  return activeEditorFile(view)?.id ?? view.tabs.find((tab) => tab.kind === "editor")?.id;
}

/** The group whose tabs show in the panel's header: the first in the tree. */
export function primaryGroup(layout: Layout<string>): GroupNode<string> | undefined {
  return listGroups(layout.root)[0];
}

/** The slots of a group, in its order. */
export function groupSlots(group: GroupNode<string>): readonly string[] {
  return group.kind === "pane" ? [group.id] : group.panes.map((pane) => pane.id);
}

/** Runs a layout action on a view's layout; the result is unchanged when the view has none. */
export function runLayout(layout: Layout<string>, action: LayoutAction<string>): Layout<string> {
  return reduceLayout(layout, action, WORKBENCH_RULES);
}

/**
 * The group a new slot joins: the one that last had the focus on a slot of its kind, else the
 * focused one. The focus is this device's, so the group goes to the desk as `bench.add`'s place.
 */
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

/** The groups folded away by a collapse, in tree order. */
export function foldedGroups(layout: Layout<string>): readonly GroupNode<string>[] {
  const walk = (node: LayoutNode<string>, folded: boolean): readonly GroupNode<string>[] =>
    node.kind === "split"
      ? node.children.flatMap((child) => walk(child.node, folded || child.collapsed === true))
      : folded
        ? [node]
        : [];

  return walk(layout.root, false);
}
