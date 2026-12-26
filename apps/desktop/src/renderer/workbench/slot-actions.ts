import { focusIfLost } from "../lib/focus-owner.ts";
import { layoutFits } from "../layout/geometry.ts";
import { findGroup, listGroups } from "../layout/tree.ts";
import type { Edge, Place } from "../layout/tree.ts";
import { EDITOR } from "./base-kinds.ts";
import { workbenchTabLabel } from "./kinds.ts";
import { tabSlot } from "./model.ts";
import type { WorkbenchTab, WorkbenchViewKey, WorkbenchViewState } from "./model.ts";
import { workbench } from "./store.ts";
import { closeTab } from "./tab-views.ts";
import { readFrame } from "./workbench-frame.ts";
import type { WorkbenchFrame } from "./workbench-frame.ts";
import { groupSlots, primaryGroup, runLayout, WORKBENCH_METRICS } from "./workbench-layout.ts";

export function slotLabel(
  tabs: readonly WorkbenchTab[],
  slot: string,
  name: (tab: WorkbenchTab) => string = workbenchTabLabel,
): string {
  const tab = tabs.find((candidate) => tabSlot(candidate) === slot);

  if (tab === undefined) return slot;

  return tab.kind === "file" ? EDITOR.label : name(tab);
}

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
    moved !== layout && (body === undefined || layoutFits(moved.root, body, WORKBENCH_METRICS))
  );
}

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

export function holdsKeyboard(): boolean {
  return (
    document.activeElement?.closest("[data-nyte-workbench], [data-nyte-browser-guests]") != null
  );
}

export function closeShownTab(view: WorkbenchViewKey): void {
  const { active } = workbench.getView(view);

  if (active !== null) {
    void closeTab(view, active).then((closed) => {
      if (closed) focusIfLost(() => focusShownTab(view));
    });

    return;
  }

  workbench.dispatch(view, { kind: "toggle" });
}

function focusShownTab(view: WorkbenchViewKey): void {
  const { active, tabs } = workbench.getView(view);
  const tab = tabs.find((candidate) => candidate.id === active);

  if (tab !== undefined) document.getElementById(`${view}-tab-${tabSlot(tab)}`)?.focus();
}

export async function closeSlot(view: WorkbenchViewKey, slot: string): Promise<boolean> {
  const tabs = workbench.getView(view).tabs.filter((tab) => tabSlot(tab) === slot);
  const closed = await Promise.all(tabs.map((tab) => closeTab(view, tab.id)));

  return closed.every(Boolean);
}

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

export function closeSlots(view: WorkbenchViewKey, slots: readonly string[]): void {
  void slots.reduce<Promise<boolean>>(
    (previous, slot) => previous.then((closed) => (closed ? closeSlot(view, slot) : false)),
    Promise.resolve(true),
  );
}
