import type { PointerEvent } from "react";

export function titleWhenCut(event: PointerEvent<HTMLElement>): void {
  const label = event.currentTarget;

  if (label.scrollWidth > label.clientWidth && !label.parentElement?.closest("[title]")) {
    label.title = label.textContent;
  } else {
    label.removeAttribute("title");
  }
}
