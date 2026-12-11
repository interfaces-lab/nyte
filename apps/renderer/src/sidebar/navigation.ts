import type { KeyboardEvent } from "react";

const STOPS = "button:not(:disabled), a[href]";

function stopVisible(stop: HTMLElement): boolean {
  if (typeof stop.checkVisibility === "function") return stop.checkVisibility();

  return !stop.hidden && stop.closest("[hidden]") === null;
}

export function moveListFocus(event: KeyboardEvent<HTMLElement>): void {
  const current = event.target;

  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    !(current instanceof HTMLElement)
  ) {
    return;
  }

  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(STOPS)].filter(
    (stop) => stop.closest('[data-slot="row-actions"]') === null && stopVisible(stop),
  );

  const index = stops.indexOf(current);

  if (index === -1) return;
  const target = resolveListFocusTarget(event.key, current, stops, index);

  if (target === undefined) return;
  event.preventDefault();

  if (target === "toggle") current.click();
  else target.focus();
}

export interface ListStop {
  matches(selector: string): boolean;
  getAttribute(name: string): string | null;
  closest(selector: string): {
    querySelector(selector: string): ListStop | null;
  } | null;
}

export function resolveListFocusTarget<T extends ListStop>(
  key: string,
  current: T,
  stops: readonly T[],
  index: number,
): T | "toggle" | undefined {
  const header = current.matches("[data-list-header]");
  const expanded = current.getAttribute("aria-expanded") === "true";

  switch (key) {
    case "ArrowDown":
      return stops[index + 1];
    case "ArrowUp":
      return stops[index - 1];
    case "Home":
      return stops[0];
    case "End":
      return stops.at(-1);
    case "ArrowRight":
      if (!header) return undefined;

      return expanded ? stops[index + 1] : "toggle";
    case "ArrowLeft":
      if (header) return expanded ? "toggle" : undefined;

      return (
        stops.find(
          (stop) =>
            stop === current.closest("[data-list-group]")?.querySelector("[data-list-header]"),
        ) ?? undefined
      );
    default:
      return undefined;
  }
}
