import { useLayoutEffect } from "react";
import type { RefObject } from "react";

/** Marks the panel that takes the focus when the control that has it goes away. */
export const FOCUS_PANEL = { "data-focus-panel": "", tabIndex: -1 } as const;

export function focusPanelAround(element: Element | null): void {
  element?.closest<HTMLElement>("[data-focus-panel]")?.focus({ preventScroll: true });
}

/** Gives the focus to the panel when what holds it is taken away, and not to nothing. */
export function useKeptFocus(ref: RefObject<HTMLElement | null>): void {
  // oxlint-disable-next-line nyte-code/no-direct-effect -- a layout cleanup runs while the element and its focus are still there
  useLayoutEffect(() => {
    const element = ref.current;

    return () => {
      if (element?.contains(document.activeElement) === true) focusPanelAround(element);
    };
  }, [ref]);
}
