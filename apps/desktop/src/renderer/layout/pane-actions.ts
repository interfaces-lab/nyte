import { findGroup, findPane, listGroups, listPanes, stepPane, visibleGroups } from "./tree.ts";
import type { Edge, Layout, LayoutAction } from "./tree.ts";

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

export type TreeChange = Extract<
  LayoutAction<never>,
  { readonly kind: "focus" | "zoom" | "collapse" }
>;

export interface PaneLimits {
  readonly splits: boolean;
  readonly maxGroups: number | undefined;
  readonly fits?: (target: string, edge: Edge) => boolean;
}

export type PaneOutcome =
  | { readonly kind: "focus"; readonly pane: string }
  | { readonly kind: "tree"; readonly changes: readonly TreeChange[] }
  | { readonly kind: "split"; readonly pane: string; readonly edge: Edge }
  | { readonly kind: "close"; readonly pane: string; readonly group: string };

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
    case "pane.split.down": {
      const edge = action === "pane.split.right" ? "end" : "bottom";
      const allowed =
        limits.splits &&
        (limits.maxGroups === undefined || groups < limits.maxGroups) &&
        limits.fits?.(target, edge) !== false;

      return allowed ? { kind: "split", pane: target, edge } : undefined;
    }

    case "pane.zoom":
      if (zoomed) return { kind: "tree", changes: [{ kind: "zoom", pane: null }] };

      return groups > 1 ? { kind: "tree", changes: [{ kind: "zoom", pane: target }] } : undefined;
    case "pane.close":
      return listPanes(layout.root).length > 1
        ? { kind: "close", pane: target, group: group.id }
        : undefined;
    case "pane.collapse":
      return visibleGroups({ ...layout, zoom: null }).length > 1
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

export function availablePaneActions<C>(
  layout: Layout<C>,
  target: string,
  limits: PaneLimits,
): readonly PaneActionName[] {
  return PANE_ACTIONS.filter(
    (action) => resolvePaneAction(layout, action, target, limits) !== undefined,
  );
}
