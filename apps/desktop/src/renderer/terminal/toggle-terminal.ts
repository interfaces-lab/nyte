import { resolvePaneAction } from "../layout/pane-actions.ts";
import type { PaneLimits } from "../layout/pane-actions.ts";
import { findGroup, shownPane, visibleGroups } from "../layout/tree.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import { layoutHandle } from "../workbench/workbench-frame.ts";
import { groupSlots, primaryGroup } from "../workbench/workbench-layout.ts";
import { launchTerminal } from "./terminal-tabs.ts";

const NO_SPLITS: PaneLimits = { splits: false, maxGroups: undefined };

export function toggleTerminal(view: WorkbenchViewKey): void {
  const state = workbench.getView(view);
  const active = state.tabs.find((tab) => tab.id === state.active);
  const terminal = state.tabs.find((tab) => tab.kind === "terminal" && tab.owner === "user");
  const layout = state.layout;
  const dock =
    terminal === undefined || layout === null ? undefined : findGroup(layout.root, terminal.id);
  const primary = layout === null ? undefined : primaryGroup(layout);

  if (state.expanded && layout !== null && dock !== undefined && dock.id !== primary?.id) {
    const shown = visibleGroups(layout).some((group) => group.id === dock.id);
    const focused = groupSlots(dock).includes(layout.focus[0]);
    const action = shown && focused ? "pane.collapse" : "pane.focus";
    const pane = shownPane(dock).id;
    const handle = layoutHandle(view);

    if (
      action === "pane.collapse" &&
      resolvePaneAction(layout, action, pane, NO_SPLITS) === undefined
    ) {
      workbench.dispatch(view, { kind: "toggle" });

      return;
    }

    if (handle === undefined) {
      const outcome = resolvePaneAction(layout, action, pane, NO_SPLITS);

      const changes =
        outcome?.kind === "tree"
          ? outcome.changes
          : outcome?.kind === "focus"
            ? [{ kind: "focus", pane: outcome.pane } as const]
            : [];

      for (const change of changes) workbench.dispatch(view, { kind: "layout", action: change });
    } else handle.dispatch(action, pane);

    return;
  }

  if (state.expanded && active?.kind === "terminal") workbench.dispatch(view, { kind: "toggle" });
  else if (terminal !== undefined) workbench.dispatch(view, { kind: "activate", id: terminal.id });
  else launchTerminal(view);
}

export function terminalChord(
  event: Pick<
    KeyboardEvent,
    "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing"
  >,
): "toggle" | "new" | undefined {
  if (event.isComposing || event.code !== "Backquote" || !event.ctrlKey) return undefined;

  if (event.metaKey || event.altKey) return undefined;

  return event.shiftKey ? "new" : "toggle";
}
