import type { PointerEvent } from "react";

/**
 * A `pointerenter` handler for a label cut off with an ellipsis: while the text doesn't fit, the
 * label's `title` holds all of it, so hovering shows it whole. A `title` further out wins.
 */
export function titleWhenCut(event: PointerEvent<HTMLElement>): void {
  const label = event.currentTarget;

  if (label.scrollWidth > label.clientWidth && !label.parentElement?.closest("[title]")) {
    label.title = label.textContent;
  } else {
    label.removeAttribute("title");
  }
}
