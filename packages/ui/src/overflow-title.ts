import type { PointerEvent } from "react";

/**
 * A `pointerenter` handler for a label cut off with an ellipsis. When the text doesn't fit, it puts
 * the whole text in the label's `title`, so hovering shows it. When the text fits, or an ancestor
 * already has a `title`, it removes the label's own.
 */
export function titleWhenCut(event: PointerEvent<HTMLElement>): void {
  const label = event.currentTarget;

  if (label.scrollWidth > label.clientWidth && !label.parentElement?.closest("[title]")) {
    label.title = label.textContent;
  } else {
    label.removeAttribute("title");
  }
}
