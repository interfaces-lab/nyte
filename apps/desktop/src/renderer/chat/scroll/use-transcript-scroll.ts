import { useRef, useState } from "react";
import type { RefObject } from "react";
import {
  IDLE_HISTORY,
  endScroll,
  initialScroll,
  nextHistory,
  nextMode,
  sampleScroll,
  settleScroll,
  touchScroll,
  wroteScroll,
} from "./follow-mode.ts";
import type { HistoryEvent, HistoryPager, TranscriptScroll } from "./follow-mode.ts";
import {
  distanceFromEnd,
  frameHasInput,
  syncScrollButton,
  syncSticky,
  topIn,
} from "./viewport-dom.ts";

const ROW = "[data-row-key]";

const EARLIER_SCREENS = 3;

const EARLIER_ROW = "earlier";

interface RowTop {
  readonly key: string;
  readonly top: number;
}

export interface TranscriptScrollOptions {
  readonly ready: boolean;
  /** The composer dock laid over the transcript's end; it holds the scroll-to-bottom button. */
  readonly dock: HTMLElement | null;
  /** Loads the page of turns before the oldest shown and answers how many came. */
  readonly loadEarlier: (() => Promise<number>) | undefined;
}

export interface TranscriptScrollHandle {
  readonly viewport: HTMLDivElement | null;
  readonly setViewport: (element: HTMLDivElement | null) => void;
  readonly content: RefObject<HTMLDivElement | null>;
  readonly dockHeight: number;
  readonly onPresent: () => void;
  readonly onResize: () => void;
  readonly onHold: (element: Element) => void;
  readonly onInput: (upward: boolean) => void;
  readonly onPress: (pressed: boolean) => void;
  readonly onDock: (height: number) => void;
  readonly onWheel: (delta: number) => void;
  readonly onPage: (direction: 1 | -1) => void;
  readonly follow: () => void;
  readonly earlierStalled: boolean;
  readonly askEarlier: () => void;
}

function rowKey(element: Element | null | undefined): string | undefined {
  return element instanceof HTMLElement ? element.dataset.rowKey : undefined;
}

function topRow(viewport: HTMLElement): RowTop | undefined {
  const edge = viewport.getBoundingClientRect().top;

  for (const row of viewport.querySelectorAll(ROW)) {
    const box = row.getBoundingClientRect();
    const key = rowKey(row);

    if (
      box.bottom > edge + 1 &&
      key !== undefined &&
      key !== EARLIER_ROW &&
      getComputedStyle(row).position !== "sticky"
    ) {
      return { key, top: box.top - edge };
    }
  }

  return undefined;
}

function rowByKey(viewport: HTMLElement, key: string): Element | null {
  return viewport.querySelector(`[data-row-key="${CSS.escape(key)}"]`);
}

/**
 * NEW GLUE, not a port: drives the ported `follow-mode.ts` rules for a list that renders every
 * row, in place of the old app's virtualized transcript. Reading without an anchor holds the top
 * visible row where it is, which the old virtualizer did by adjusting for rows above the fold.
 */
export function useTranscriptScroll({
  ready,
  dock,
  loadEarlier,
}: TranscriptScrollOptions): TranscriptScrollHandle {
  const [viewport, setViewportState] = useState<HTMLDivElement | null>(null);
  const scrollport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [dockHeight, setDockHeight] = useState(0);
  const position = useRef<TranscriptScroll>(initialScroll({ kind: "end" }));
  const reading = useRef<RowTop | undefined>(undefined);
  const history = useRef<HistoryPager>(IDLE_HISTORY);
  const [earlierStalled, setEarlierStalled] = useState(false);

  const write = (target: number): void => {
    const viewport = scrollport.current;
    if (viewport === null) return;
    position.current = wroteScroll(
      position.current,
      target,
      viewport.scrollHeight - viewport.clientHeight,
    );
    viewport.scrollTop = target;
  };

  const pageHistory = (event: HistoryEvent): void => {
    if (loadEarlier === undefined) return;
    const step = nextHistory(history.current, event);

    if (step.pager.stalled !== history.current.stalled) setEarlierStalled(step.pager.stalled);
    history.current = step.pager;

    if (step.action === "next-frame") requestAnimationFrame(() => presentHistory());

    if (step.action === "load") {
      void loadEarlier().then(
        (count) => pageHistory({ kind: "loaded", count }),
        () => pageHistory({ kind: "failed", now: performance.now() }),
      );
    }
  };

  const presentHistory = (): void => {
    const viewport = scrollport.current;
    if (viewport === null) return;
    const mode = position.current.mode;

    pageHistory({
      kind: "present",
      nearTop: viewport.scrollTop < EARLIER_SCREENS * viewport.clientHeight,
      opening: mode.kind === "following" && mode.opening,
      now: performance.now(),
      top: rowKey(viewport.querySelector(ROW)),
      older: true,
    });
  };

  const settle = (): void => {
    const viewport = scrollport.current;
    if (viewport === null) return;
    const mode = position.current.mode;
    const anchor = mode.kind === "reading" ? mode.anchor : null;
    const row = anchor === null ? null : rowByKey(viewport, anchor.key);
    const connected = anchor?.element === undefined || anchor.element.isConnected;

    const settled = settleScroll(position.current, {
      now: performance.now(),
      distance: distanceFromEnd(viewport),
      ready,
      anchor:
        anchor === null
          ? null
          : {
              connected,
              rowTop: row === null ? undefined : topIn(viewport, row),
              elementTop:
                anchor.element === undefined || !connected
                  ? undefined
                  : topIn(viewport, anchor.element),
            },
    });

    position.current = settled.state;

    if (settled.action.kind === "end") {
      write(viewport.scrollHeight - viewport.clientHeight);
    } else if (settled.action.kind === "offset") {
      write(viewport.scrollTop + settled.action.by);
    } else if (settled.state.mode.kind === "reading" && settled.state.mode.anchor === null) {
      const held = reading.current;
      const element = held === undefined ? null : rowByKey(viewport, held.key);
      const drift =
        element === null || held === undefined ? 0 : topIn(viewport, element) - held.top;

      if (Math.abs(drift) > 0.5) write(viewport.scrollTop + drift);
    }
  };

  return {
    viewport,
    setViewport: (element) => {
      scrollport.current = element;
      setViewportState(element);
    },
    content,
    dockHeight,
    onPresent: () => {
      const viewport = scrollport.current;
      if (viewport === null) return;
      position.current = sampleScroll(position.current, {
        offset: viewport.scrollTop,
        height: viewport.scrollHeight,
        clientHeight: viewport.clientHeight,
        frameInput: frameHasInput(viewport),
        now: performance.now(),
      }).state;
      reading.current = topRow(viewport);
      syncSticky(viewport);
      syncScrollButton(viewport, dock);
      presentHistory();
    },
    onResize: () => {
      const viewport = scrollport.current;
      if (viewport === null) return;
      settle();
      syncSticky(viewport);
      syncScrollButton(viewport, dock);
      presentHistory();
    },
    onHold: (element) => {
      const key = rowKey(element.closest(ROW));
      const viewport = scrollport.current;

      if (key === undefined || viewport === null) return;
      position.current = {
        ...position.current,
        mode: nextMode(position.current.mode, {
          kind: "held",
          anchor: { key, element, top: topIn(viewport, element) },
        }),
      };
    },
    onInput: (upward) => {
      position.current = touchScroll(position.current, upward, performance.now());
    },
    onPress: (pressed) => {
      position.current = { ...position.current, input: { ...position.current.input, pressed } };
    },
    onDock: setDockHeight,
    onWheel: (delta) => {
      const viewport = scrollport.current;
      if (viewport === null) return;
      position.current = touchScroll(position.current, delta < 0, performance.now());
      write(viewport.scrollTop + delta);
    },
    onPage: (direction) => {
      const viewport = scrollport.current;
      if (viewport === null) return;
      position.current = touchScroll(position.current, direction < 0, performance.now());
      write(viewport.scrollTop + direction * (viewport.clientHeight - dockHeight) * 0.9);
    },
    follow: () => {
      const viewport = scrollport.current;
      if (viewport === null) return;
      position.current = endScroll(position.current);
      write(viewport.scrollHeight - viewport.clientHeight);
    },
    earlierStalled,
    askEarlier: () => {
      const viewport = scrollport.current;
      if (viewport === null) return;
      pageHistory({ kind: "asked", top: rowKey(viewport.querySelector(ROW)), older: true });
    },
  };
}
