import { ContextMenuItem, ContextMenuSeparator } from "@nyte-ai/ui/context-menu";
import type { ReactElement } from "react";
import type { WorkbenchViewKey } from "./model.ts";
import { useWorkbenchViewState } from "./store.ts";
import { useWorkbenchFrame } from "./workbench-frame.ts";
import {
  closeSlot,
  closeSlots,
  moveSlot,
  moveToMain,
  outsideMain,
  slotFits,
  slotsBeside,
  splitPlace,
} from "./slot-actions.ts";

/**
 * The layout and close items of a workbench tab's menu: split it beside its group, move it back to
 * the main group, and close it, the rest of its group or the tabs after it.
 */
export function SlotMenuItems({
  viewKey,
  slot,
  onClose,
}: {
  readonly viewKey: WorkbenchViewKey;
  readonly slot: string;
  readonly onClose?: () => void;
}): ReactElement {
  const view = useWorkbenchViewState(viewKey);
  const body = useWorkbenchFrame(viewKey).body;
  const right = splitPlace(view, slot, "end");
  const down = splitPlace(view, slot, "bottom");
  const others = slotsBeside(view, slot, "others");
  const after = slotsBeside(view, slot, "after");

  return (
    <>
      <ContextMenuItem
        icon="split-right"
        disabled={right === undefined || !slotFits(view, body, slot, right)}
        onClick={() => {
          if (right !== undefined) moveSlot(viewKey, slot, right);
        }}
      >
        Split Right
      </ContextMenuItem>
      <ContextMenuItem
        icon="split-down"
        disabled={down === undefined || !slotFits(view, body, slot, down)}
        onClick={() => {
          if (down !== undefined) moveSlot(viewKey, slot, down);
        }}
      >
        Split Down
      </ContextMenuItem>
      {outsideMain(view, slot) && (
        <ContextMenuItem icon="arrow-up" onClick={() => moveToMain(viewKey, slot)}>
          Move to Main Group
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        icon="x"
        onClick={() => {
          if (onClose === undefined) void closeSlot(viewKey, slot);
          else onClose();
        }}
      >
        Close Tab
      </ContextMenuItem>
      <ContextMenuItem disabled={others.length === 0} onClick={() => closeSlots(viewKey, others)}>
        Close Others
      </ContextMenuItem>
      <ContextMenuItem disabled={after.length === 0} onClick={() => closeSlots(viewKey, after)}>
        Close to the Right
      </ContextMenuItem>
    </>
  );
}
