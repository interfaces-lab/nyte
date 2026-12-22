import type { KeyboardEvent } from "react";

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
  readonly out: boolean;
}

export const DRAG_THRESHOLD = 4;

export const LEAVE_DISTANCE = 12;

export const MOVE_SHORTCUTS = "Alt+Shift+ArrowLeft Alt+Shift+ArrowRight";

export function readMoveStep(
  event: Pick<KeyboardEvent, "key" | "altKey" | "shiftKey" | "ctrlKey" | "metaKey">,
  rtl = false,
): -1 | 0 | 1 {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return 0;
  const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;

  return rtl ? (step === 0 ? 0 : step === 1 ? -1 : 1) : step;
}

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

export function slideDistance(drag: StripDrag, slot: string): number {
  if (drag.out) return 0;

  if (slot === drag.slot) return drag.offset;
  const index = drag.order.indexOf(slot);
  const room = (drag.widths.get(drag.slot) ?? 0) + drag.gap;

  if (drag.from < drag.target && index > drag.from && index <= drag.target) return -room;

  if (drag.target < drag.from && index >= drag.target && index < drag.from) return room;

  return 0;
}
