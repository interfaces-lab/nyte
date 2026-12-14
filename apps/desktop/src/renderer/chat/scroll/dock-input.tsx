import { useEffectEvent } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { pages, scrollsWithin } from "./viewport-dom.ts";

/** The composer dock, which lies over the end of the transcript. */
export interface TranscriptDock {
  /** The trays and the composer. Wheel over any of it scrolls the transcript, and it holds the scroll-to-bottom button. */
  readonly element: HTMLElement;
  /** The composer with its footer. The transcript ends above it and fades out there, while the trays lie over the transcript. */
  readonly composer: HTMLElement;
  /** PageUp and PageDown in the composer page the transcript. */
  readonly paging: boolean;
}

export function DockInput({
  dock,
  onResize,
  onWheel,
  onPage,
}: {
  readonly dock: TranscriptDock;
  readonly onResize: (height: number) => void;
  readonly onWheel: (delta: number) => void;
  readonly onPage: (direction: 1 | -1) => void;
}): null {
  const resized = useEffectEvent(onResize);
  const wheeled = useEffectEvent(onWheel);

  const keyed = useEffectEvent((event: KeyboardEvent): void => {
    if (!dock.paging || !pages(event)) return;
    event.preventDefault();
    onPage(event.key === "PageDown" ? 1 : -1);
  });

  useMountEffect(() => {
    const resize = new ResizeObserver(() => resized(dock.composer.getBoundingClientRect().height));
    resize.observe(dock.composer);

    const listeners = new AbortController();
    const signal = listeners.signal;

    dock.element.addEventListener(
      "wheel",
      (event) => {
        if (!scrollsWithin(event.target, dock.element)) wheeled(event.deltaY);
      },
      { passive: true, signal },
    );
    dock.element.addEventListener("keydown", keyed, { signal });

    return () => {
      listeners.abort();
      resize.disconnect();
    };
  });

  return null;
}
