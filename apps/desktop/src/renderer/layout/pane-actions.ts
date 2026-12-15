import { findGroup, findPane, listGroups, listPanes, stepPane } from "./tree.ts";
import type { Edge, Layout, LayoutAction } from "./tree.ts";

/**
 * What a pane's chrome asks of its layout: a named action for an explicit pane. The chrome only
 * names the action; the layout decides what it comes to for the tree it holds, so no button owns
 * layout logic.
 */
export const PANE_ACTIONS = [
  "pane.focus",
  "pane.focus_next",
  "pane.focus_previous",
  "pane.split.right",
  "pane.split.down",
  "pane.zoom",
  "pane.close",
  "pane.collapse",
] as const;

export type PaneActionName = (typeof PANE_ACTIONS)[number];

/** A change to the tree that carries no content, which the layout can make from a name alone. */
export type TreeChange = Extract<
  LayoutAction<never>,
  { readonly kind: "focus" | "zoom" | "collapse" }
>;

/** What the layout's owner allows beyond the tree's own shape. */
export interface PaneLimits {
  /** The owner makes the content of a new pane, so a split is possible at all. */
  readonly splits: boolean;
  /** The most groups the layout holds; a split past it is refused. */
  readonly maxGroups: number | undefined;
}

/**
 * What a named action comes to. `focus` also moves the keyboard focus into the pane. `split` and
 * `close` go to the layout's owner, who makes or lets go of the pane's content.
 */
export type PaneOutcome =
  | { readonly kind: "focus"; readonly pane: string }
  | { readonly kind: "tree"; readonly changes: readonly TreeChange[] }
  | { readonly kind: "split"; readonly pane: string; readonly edge: Edge }
  | { readonly kind: "close"; readonly pane: string; readonly group: string };

/** Resolves an action for a pane, or undefined when it would do nothing in this layout. */
export function resolvePaneAction<C>(
  layout: Layout<C>,
  action: PaneActionName,
  target: string,
  limits: PaneLimits,
): PaneOutcome | undefined {
  const group = findGroup(layout.root, target);

  if (group === undefined || findPane(layout, target) === undefined) return undefined;
  const groups = listGroups(layout.root).length;
  const zoomed = layout.zoom !== null && findGroup(layout.root, layout.zoom) === group;

  switch (action) {
    case "pane.focus":
      return { kind: "focus", pane: target };
    case "pane.focus_next":
    case "pane.focus_previous": {
      const next = stepPane(layout, action === "pane.focus_next" ? 1 : -1, target);

      return next === undefined ? undefined : { kind: "focus", pane: next };
    }

    case "pane.split.right":
    case "pane.split.down":
      return limits.splits && (limits.maxGroups === undefined || groups < limits.maxGroups)
        ? { kind: "split", pane: target, edge: action === "pane.split.right" ? "end" : "bottom" }
        : undefined;
    case "pane.zoom":
      if (zoomed) return { kind: "tree", changes: [{ kind: "zoom", pane: null }] };

      return groups > 1 ? { kind: "tree", changes: [{ kind: "zoom", pane: target }] } : undefined;
    case "pane.close":
      return listPanes(layout.root).length > 1
        ? { kind: "close", pane: target, group: group.id }
        : undefined;
    case "pane.collapse":
      return groups > 1
        ? {
            kind: "tree",
            changes: [
              ...(layout.zoom === null ? [] : [{ kind: "zoom", pane: null } as const]),
              { kind: "collapse", node: group.id, collapsed: true },
            ],
          }
        : undefined;
    default: {
      const _exhaustive: never = action;

      return _exhaustive;
    }
  }
}

/** The actions that would do something for a pane now, for chrome to offer or switch off. */
export function availablePaneActions<C>(
  layout: Layout<C>,
  target: string,
  limits: PaneLimits,
): readonly PaneActionName[] {
  return PANE_ACTIONS.filter(
    (action) => resolvePaneAction(layout, action, target, limits) !== undefined,
  );
}
