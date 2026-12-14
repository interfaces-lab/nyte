import { minimumLength } from "../layout/geometry.ts";
import { findGroup, listGroups } from "../layout/tree.ts";
import type { Edge, Place } from "../layout/tree.ts";
import { fileActions } from "../editor/file-store.ts";
import { closeTab } from "./close-tab.ts";
import { EDITOR_SLOT, tabSlot, WORKBENCH_KINDS } from "./model.ts";
import type { WorkbenchTab, WorkbenchViewKey, WorkbenchViewState } from "./model.ts";
import { workbench } from "./store.ts";
import { readFrame } from "./workbench-frame.ts";
import type { WorkbenchFrame } from "./workbench-frame.ts";
import { groupSlots, primaryGroup, runLayout, WORKBENCH_METRICS } from "./workbench-layout.ts";

/** A slot's name in a tab: the Editor, Changes, or a terminal's title when `terminal` names one. */
export function slotLabel(
  tabs: readonly WorkbenchTab[],
  slot: string,
  terminal?: (id: string) => string | undefined,
): string {
  const tab = tabs.find((candidate) => tabSlot(candidate) === slot);

  if (tab === undefined) return slot;

  if (tab.kind === "terminal") return terminal?.(tab.id) ?? WORKBENCH_KINDS.terminal.label;

  return WORKBENCH_KINDS[tab.kind === "file" ? "editor" : tab.kind].label;
}

/**
 * Whether a slot may move to `place`: the layout's rules allow it, and once moved every group
 * keeps its smallest size in the body as last measured.
 */
export function slotFits(
  view: WorkbenchViewState,
  body: WorkbenchFrame["body"],
  slot: string,
  place: Place,
): boolean {
  const layout = view.layout;

  if (layout === null) return false;
  const moved = runLayout(layout, { kind: "move", pane: slot, place });

  return (
    moved !== layout &&
    (body === undefined ||
      (minimumLength(moved.root, "row", WORKBENCH_METRICS) <= body.width &&
        minimumLength(moved.root, "column", WORKBENCH_METRICS) <= body.height))
  );
}

/** Where Split Right and Split Down put a slot: beside its own group. */
export function splitPlace(view: WorkbenchViewState, slot: string, edge: Edge): Place | undefined {
  const layout = view.layout;
  const group = layout === null ? undefined : findGroup(layout.root, slot);

  return group === undefined ? undefined : { kind: "beside", target: group.id, edge };
}

export function moveSlot(view: WorkbenchViewKey, slot: string, place: Place): void {
  if (!slotFits(workbench.getView(view), readFrame(view).body, slot, place)) return;
  workbench.dispatch(view, {
    kind: "layout",
    action: { kind: "move", pane: slot, place },
  });
}

/** Whether the slot shows in another group than the one in the titlebar. */
export function outsideMain(view: WorkbenchViewState, slot: string): boolean {
  const layout = view.layout;
  const primary = layout === null ? undefined : primaryGroup(layout);

  return primary !== undefined && !groupSlots(primary).includes(slot);
}

export function moveToMain(view: WorkbenchViewKey, slot: string): void {
  const layout = workbench.getView(view).layout;
  const primary = layout === null ? undefined : primaryGroup(layout);
  const anchor = primary === undefined ? undefined : groupSlots(primary)[0];

  if (anchor === undefined || anchor === slot) return;
  workbench.dispatch(view, {
    kind: "layout",
    action: {
      kind: "move",
      pane: slot,
      place: { kind: "into", target: anchor },
    },
  });
}

/**
 * Closes a group by moving its tabs into the main group; closing the main group moves them into
 * the next one, which becomes the main group.
 */
export function closeGroup(view: WorkbenchViewKey, group: string): void {
  const layout = workbench.getView(view).layout;

  if (layout === null) return;
  const groups = listGroups(layout.root);
  const closing = groups.find((entry) => entry.id === group);
  const into = groups.find((entry) => entry.id !== group);
  const anchor = into === undefined ? undefined : groupSlots(into)[0];

  if (closing === undefined || anchor === undefined) return;

  for (const slot of groupSlots(closing)) {
    workbench.dispatch(view, {
      kind: "layout",
      action: {
        kind: "move",
        pane: slot,
        place: { kind: "into", target: anchor },
      },
    });
  }
}

/**
 * Closes every tab of a slot: the Editor's files, asking first for one with unsaved changes, or
 * the slot's tab, asking first for a running shell. True when it closed without asking.
 */
export async function closeSlot(view: WorkbenchViewKey, slot: string): Promise<boolean> {
  if (slot !== EDITOR_SLOT) {
    const outcome = await closeTab(view, slot);

    return outcome.kind === "closed";
  }

  let closed = true;

  for (const entry of workbench.getView(view).tabs) {
    if (entry.kind === "editor") workbench.dispatch(view, { kind: "close", id: entry.id });

    if (entry.kind === "file" && !fileActions.close(view, entry.id)) closed = false;
  }

  return closed;
}

/** The slots Close Others and Close to the Right close: the rest of the slot's group, or those after it. */
export function slotsBeside(
  state: WorkbenchViewState,
  slot: string,
  which: "others" | "after",
): readonly string[] {
  const group = state.layout === null ? undefined : findGroup(state.layout.root, slot);
  const slots = group === undefined ? [...new Set(state.tabs.map(tabSlot))] : groupSlots(group);
  const at = slots.indexOf(slot);

  return which === "others"
    ? slots.filter((entry) => entry !== slot)
    : slots.filter((_, index) => index > at);
}

/** Closes slots one after another, stopping at the first that asks the person. */
export function closeSlots(view: WorkbenchViewKey, slots: readonly string[]): void {
  void slots.reduce<Promise<boolean>>(
    (previous, slot) => previous.then((closed) => (closed ? closeSlot(view, slot) : false)),
    Promise.resolve(true),
  );
}
