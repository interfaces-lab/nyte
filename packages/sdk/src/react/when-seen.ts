interface Page {
  readonly visibilityState: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

declare const document: Page | undefined;

const held = new Set<() => void>();

function page(): Page | undefined {
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- the terminal and the phone have no document, not even one that is undefined
  return typeof document === "undefined" ? undefined : document;
}

function release(): void {
  const shown = page();
  if (shown?.visibilityState === "hidden") return;
  shown?.removeEventListener("visibilitychange", release);
  const due = [...held];
  held.clear();
  for (const run of due) run();
}

/** Runs `run` now, or once when a hidden page is next seen, however often it was asked for. */
export function whenSeen(run: () => void): void {
  const shown = page();
  if (shown === undefined || shown.visibilityState !== "hidden") {
    run();
    return;
  }
  if (held.size === 0) shown.addEventListener("visibilitychange", release);
  held.add(run);
}
