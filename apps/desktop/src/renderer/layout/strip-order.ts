import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import {
  DRAG_THRESHOLD,
  moveStripDrag,
  readMoveStep,
  slideDistance,
  startStripDrag,
} from "./strip-drag.ts";
import type { StripDrag } from "./strip-drag.ts";

interface Press {
  readonly id: string;
  readonly pointerId: number;
  readonly x: number;
  readonly element: HTMLElement;
}

export interface StripTabProps {
  readonly "data-strip-slot": string;
  readonly style: CSSProperties | undefined;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onClickCapture: (event: {
    preventDefault: () => void;
    stopPropagation: () => void;
  }) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

/**
 * Reorders a strip's tabs by pointer and by Alt+Shift with an arrow, with the shared strip model:
 * the dragged tab follows the pointer, the tabs it passes slide aside, and it lands on release. A
 * click that ends a drag doesn't count. Each tab sits alone in a slot, and the slots share one
 * parent element.
 *
 * A press starts on a tab and is followed on the window, so its release counts wherever it lands,
 * and a drag lives only while that press is held.
 */
export function useStripOrder({
  ids,
  onMove,
}: {
  readonly ids: readonly string[];
  readonly onMove: (id: string, index: number) => void;
}): {
  readonly tabProps: (id: string) => StripTabProps;
  /** The tab being dragged, which follows the pointer while the others slide. */
  readonly dragging: string | undefined;
} {
  const press = useRef<Press | undefined>(undefined);
  const live = useRef<StripDrag | undefined>(undefined);
  const swallow = useRef(false);
  const [drag, setDrag] = useState<StripDrag>();

  const settle = (next: StripDrag | undefined): void => {
    live.current = next;
    setDrag(next);
  };

  const finish = (how: "release" | "cancel"): void => {
    const pressed = press.current;
    const ended = live.current;

    press.current = undefined;

    if (pressed?.element.hasPointerCapture(pressed.pointerId) === true) {
      pressed.element.releasePointerCapture(pressed.pointerId);
    }

    if (ended === undefined) return;
    settle(undefined);

    if (how === "cancel") return;
    swallow.current = true;
    setTimeout(() => {
      swallow.current = false;
    }, 0);

    if (ended.target !== ended.from) onMove(ended.slot, ended.target);
  };

  const follow = useEffectEvent((event: PointerEvent): void => {
    const pressed = press.current;

    if (pressed === undefined || pressed.pointerId !== event.pointerId) return;

    if (event.type !== "pointermove" || event.buttons === 0) {
      finish(event.type === "pointerup" ? "release" : "cancel");

      return;
    }

    let current = live.current;

    if (current === undefined) {
      if (Math.abs(event.clientX - pressed.x) < DRAG_THRESHOLD) return;
      const list = pressed.element.parentElement?.parentElement;

      current = list == null ? undefined : startStripDrag(list, pressed.id, pressed.x);

      if (current === undefined) return;
      pressed.element.setPointerCapture(pressed.pointerId);
    }

    settle(moveStripDrag(current, event.clientX, false));
  });

  useMountEffect(() => {
    const listening = new AbortController();

    for (const type of ["pointermove", "pointerup", "pointercancel"] as const) {
      window.addEventListener(type, follow, { capture: true, signal: listening.signal });
    }

    return () => listening.abort();
  });

  return {
    dragging: drag?.slot,
    tabProps: (id) => {
      const shift = drag === undefined ? 0 : slideDistance(drag, id);

      return {
        "data-strip-slot": id,
        style: shift === 0 ? undefined : { transform: `translateX(${String(shift)}px)` },
        onPointerDown: (event) => {
          if (event.button !== 0 || event.ctrlKey || event.pointerType === "touch") return;
          const control =
            event.target instanceof Element ? event.target.closest("button, input") : null;

          if (control !== null && control.getAttribute("role") !== "tab") return;
          press.current = {
            id,
            pointerId: event.pointerId,
            x: event.clientX,
            element: event.currentTarget,
          };
        },
        onClickCapture: (event) => {
          if (!swallow.current) return;
          event.preventDefault();
          event.stopPropagation();
        },
        onKeyDown: (event) => {
          const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
          const step = readMoveStep(event, rtl);
          const index = ids.indexOf(id) + step;

          if (step === 0 || index < 0 || index >= ids.length) return;
          event.preventDefault();
          onMove(id, index);
        },
      };
    },
  };
}
