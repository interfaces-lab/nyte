import type { KeyboardEvent } from "react";

/**
 * A tab dragged along a tab strip, the old `components/sortable-strip.tsx` without its library:
 * where each tab sat when the drag began, how far the dragged one has moved, and the index it would
 * land at. The window's tab strip and the workbench's share it; each strip marks its tabs with
 * `data-strip-slot`.
 */
export interface StripDrag {
  readonly slot: string;
  readonly order: readonly string[];
  readonly lefts: ReadonlyMap<string, number>;
  readonly widths: ReadonlyMap<string, number>;
  readonly gap: number;
  readonly grabAt: number;
  readonly offset: number;
  readonly from: number;
  readonly target: number;
  /** The pointer has left the strip, toward the workbench's body. */
  readonly out: boolean;
}

/** How far a pointer moves before a press on a tab becomes a drag. */
export const DRAG_THRESHOLD = 4;

/** How far below or above the strip the pointer goes before the tab leaves it. */
export const LEAVE_DISTANCE = 12;

export const MOVE_SHORTCUTS = "Alt+Shift+ArrowLeft Alt+Shift+ArrowRight";

/** Alt+Shift+← and → move the focused tab one place, toward the arrow in a right-to-left strip too. */
export function readMoveStep(
  event: Pick<KeyboardEvent, "key" | "altKey" | "shiftKey" | "ctrlKey" | "metaKey">,
  rtl = false,
): -1 | 0 | 1 {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return 0;
  const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;

  return rtl ? (step === 0 ? 0 : step === 1 ? -1 : 1) : step;
}

/** Measures the strip's tabs, each marked with `data-strip-slot`, as a drag of `slot` begins. */
export function startStripDrag(
  list: HTMLElement,
  slot: string,
  clientX: number,
): StripDrag | undefined {
  const items = [...list.querySelectorAll<HTMLElement>("[data-strip-slot]")];
  const order = items.flatMap((item) => item.dataset.stripSlot ?? []);
  const from = order.indexOf(slot);

  if (from < 0) return undefined;
  const lefts = new Map<string, number>();
  const widths = new Map<string, number>();

  for (const item of items) {
    const id = item.dataset.stripSlot;

    if (id === undefined) continue;
    const rect = item.getBoundingClientRect();
    lefts.set(id, rect.left);
    widths.set(id, rect.width);
  }

  const [first, second] = order;

  const gap =
    first === undefined || second === undefined
      ? 0
      : (lefts.get(second) ?? 0) - (lefts.get(first) ?? 0) - (widths.get(first) ?? 0);

  return {
    slot,
    order,
    lefts,
    widths,
    gap,
    grabAt: clientX,
    offset: 0,
    from,
    target: from,
    out: false,
  };
}

/** The drag with the pointer at `clientX`: the tab follows it within the strip, and the index it passes. */
export function moveStripDrag(drag: StripDrag, clientX: number, out: boolean): StripDrag {
  const left = drag.lefts.get(drag.slot) ?? 0;
  const width = drag.widths.get(drag.slot) ?? 0;
  const last = drag.order.at(-1) ?? drag.slot;
  const min = drag.lefts.get(drag.order[0]) ?? left;
  const max = (drag.lefts.get(last) ?? left) + (drag.widths.get(last) ?? width) - width;

  const placed = Math.min(max, Math.max(min, left + clientX - drag.grabAt));
  const centre = (id: string): number => (drag.lefts.get(id) ?? 0) + (drag.widths.get(id) ?? 0) / 2;

  const target =
    placed >= left
      ? drag.from +
        drag.order.filter((id, index) => index > drag.from && centre(id) < placed + width).length
      : drag.from -
        drag.order.filter((id, index) => index < drag.from && centre(id) > placed).length;

  return {
    ...drag,
    offset: placed - left,
    target: out ? drag.from : target,
    out,
  };
}

/** How far a tab shifts while another is dragged past it, or the dragged tab's own offset. */
export function slideDistance(drag: StripDrag, slot: string): number {
  if (drag.out) return 0;

  if (slot === drag.slot) return drag.offset;
  const index = drag.order.indexOf(slot);
  const room = (drag.widths.get(drag.slot) ?? 0) + drag.gap;

  if (drag.from < drag.target && index > drag.from && index <= drag.target) return -room;

  if (drag.target < drag.from && index >= drag.target && index < drag.from) return room;

  return 0;
}
