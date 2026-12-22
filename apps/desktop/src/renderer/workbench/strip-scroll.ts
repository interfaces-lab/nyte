/** Brings the tab into view when it becomes the selected one, and again when its own width changes. */
export function keepTabShown(tab: HTMLElement | null): (() => void) | undefined {
  if (tab === null) return undefined;

  const observer = new ResizeObserver(() =>
    tab.scrollIntoView({ block: "nearest", inline: "nearest" }),
  );

  observer.observe(tab);

  return () => observer.disconnect();
}

/** Keeps a tab strip's selected tab in view, without a slide, as the strip's own width changes. */
export function keepSelectedShown(strip: HTMLElement | null): (() => void) | undefined {
  if (strip === null) return undefined;

  const observer = new ResizeObserver(() =>
    strip
      .querySelector('[role="tab"][aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" }),
  );

  observer.observe(strip);

  return () => observer.disconnect();
}
