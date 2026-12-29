import { preferences } from "./appearance-store.ts";
import type { PaneStyle } from "./appearance-store.ts";

const FLUSH = "--nyte-shell-flush";

const MOVING = "nytePaneStyleMoving";

/** Draws the chosen pane style on the window, and moves the panes from one style to the other unless the system reduces motion. */
export function followPaneStyle(): void {
  const root = document.documentElement;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let shown = preferences.paneStyle.get();

  draw(root, shown);
  root.addEventListener("transitionend", (event) => {
    if (event.target === root && event.propertyName === FLUSH) delete root.dataset[MOVING];
  });
  preferences.paneStyle.subscribe(() => {
    const next = preferences.paneStyle.get();

    if (next === shown) return;
    shown = next;

    if (!reducedMotion.matches) root.dataset[MOVING] = "";
    draw(root, next);
  });
}

function draw(root: HTMLElement, style: PaneStyle): void {
  root.style.setProperty(FLUSH, style === "compact" ? "1" : "");
}
