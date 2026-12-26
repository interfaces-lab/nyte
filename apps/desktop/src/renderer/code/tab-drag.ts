import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";
import { listenerSet } from "../lib/listener-set.ts";
import { cursorStore, documentSlotKey } from "./cursors.ts";
import type { DocumentHandle } from "./document-handle.ts";
import { dropAt } from "../layout/drop.ts";
import type { Edge } from "../layout/tree.ts";
import {
  detachTab,
  documentPane,
  findPane,
  insertTab,
  moveTab,
  moveTabToSplit,
  splitPaneAtEdge,
  tabKey,
  tabTitle,
  totalTabCount,
} from "./split-layout.ts";
import type { DocumentTab, SplitLayout, Tab, TabTransfer } from "./split-layout.ts";

const DRAG_THRESHOLD_PX = 4;
const TAB_BAR_TOLERANCE_PX = 6;

export interface DragHoverEvent {
  readonly dragId: string;
  readonly localX: number;
  readonly localY: number;
  readonly label: string;
}

export interface AcceptTabEvent {
  readonly localX: number;
  readonly localY: number;
  readonly transfer: TabTransfer;
}

export interface CommitDropResult {
  readonly outcome: "merged" | "torn-off" | "repositioned" | "cancelled";
  readonly shouldCloseSource?: boolean;
}

export interface WindowDragBridge {
  readonly dragMove: (payload: {
    readonly dragId: string;
    readonly folder: string;
    readonly label: string;
  }) => void;
  readonly dragCancel: (dragId: string) => void;
  readonly commitDrop: (payload: {
    readonly dragId: string;
    readonly transfer: TabTransfer;
    readonly grabOffset: { readonly x: number; readonly y: number };
    readonly onlyTab: boolean;
  }) => Promise<CommitDropResult>;
  readonly closeWindow: () => void;
  readonly newWindow: () => void;
  readonly onDragHover: (listener: (event: DragHoverEvent | null) => void) => () => void;
  readonly onAcceptTab: (listener: (event: AcceptTabEvent) => void) => () => void;
}

type PaneDropZone = Edge | "center";

export type DropTarget =
  | {
      readonly kind: "tabs";
      readonly paneId: string;
      readonly beforeKey: string | undefined;
    }
  | {
      readonly kind: "pane";
      readonly paneId: string;
      readonly zone: PaneDropZone;
    };

interface TabDragPreview {
  readonly dragId: string;
  readonly sourcePaneId: string;
  readonly key: string;
  readonly tab: Tab;
  readonly label: string;
  readonly outsideViewport: boolean;
}

export interface DragPointer {
  readonly get: () => { readonly x: number; readonly y: number };
  readonly subscribe: (listener: () => void) => () => void;
}

export function pruneMapKey<Value>(
  map: ReadonlyMap<string, Value>,
  key: string,
): ReadonlyMap<string, Value> {
  if (!map.has(key)) return map;
  const next = new Map(map);

  next.delete(key);

  return next;
}

function sameDropTarget(first: DropTarget | null, second: DropTarget | null): boolean {
  if (first === second) return true;
  if (first === null || second === null || first.kind !== second.kind) return false;
  if (first.paneId !== second.paneId) return false;

  return first.kind === "tabs" && second.kind === "tabs"
    ? first.beforeKey === second.beforeKey
    : first.kind === "pane" && second.kind === "pane" && first.zone === second.zone;
}

function inViewport(clientX: number, clientY: number): boolean {
  return (
    clientX >= 0 && clientX <= window.innerWidth && clientY >= 0 && clientY <= window.innerHeight
  );
}

function hitTestStage(clientX: number, clientY: number): DropTarget | null {
  for (const strip of document.querySelectorAll<HTMLElement>("[data-editor-tabs]")) {
    const rect = strip.getBoundingClientRect();

    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top - TAB_BAR_TOLERANCE_PX ||
      clientY > rect.bottom + TAB_BAR_TOLERANCE_PX
    ) {
      continue;
    }

    const paneId = strip.closest<HTMLElement>("[data-nyte-pane]")?.dataset["nytePane"];

    if (paneId === undefined) continue;
    const rtl = getComputedStyle(strip).direction === "rtl";

    for (const tabEl of strip.querySelectorAll<HTMLElement>("[data-tab-key]")) {
      const tabRect = tabEl.getBoundingClientRect();
      const middle = tabRect.left + tabRect.width / 2;

      if (rtl ? clientX > middle : clientX < middle) {
        const beforeKey = tabEl.dataset["tabKey"];

        if (beforeKey !== undefined) return { kind: "tabs", paneId, beforeKey };
      }
    }

    return { kind: "tabs", paneId, beforeKey: undefined };
  }

  const stage = document.querySelector<HTMLElement>("[data-editor-stage] [data-nyte-layout]");
  const hit =
    stage === null ? undefined : dropAt(stage, { x: clientX, y: clientY }, { center: true });

  return hit === undefined ? null : { kind: "pane", paneId: hit.pane, zone: hit.edge };
}

function suppressNextClick(): void {
  const blockClick = (event: MouseEvent): void => {
    event.preventDefault();
    event.stopPropagation();
  };

  window.addEventListener("click", blockClick, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", blockClick, { capture: true }), 0);
}

function applyLocalDrop(
  layout: SplitLayout,
  sourcePaneId: string,
  key: string,
  target: DropTarget,
  newId: () => string,
): SplitLayout {
  if (target.kind === "tabs") {
    return moveTab(layout, sourcePaneId, key, target.paneId, target.beforeKey);
  }
  if (target.zone === "center") {
    return moveTab(layout, sourcePaneId, key, target.paneId);
  }

  return moveTabToSplit(layout, sourcePaneId, key, target.paneId, target.zone, newId);
}

function applyAcceptedTab(
  layout: SplitLayout,
  target: DropTarget | null,
  tab: Tab,
  newId: () => string,
): SplitLayout {
  if (target?.kind === "tabs") {
    return insertTab(layout, target.paneId, tab, target.beforeKey);
  }
  if (target?.kind === "pane" && target.zone !== "center") {
    const pane = findPane(layout, target.paneId);

    return pane !== undefined && pane.content.tabs.length > 0
      ? splitPaneAtEdge(layout, target.paneId, target.zone, newId, tab)
      : insertTab(layout, target.paneId, tab);
  }

  return insertTab(layout, target?.paneId ?? documentPane(layout).id, tab);
}

export function useWindowTabDrag(input: {
  readonly folder: string;
  readonly layout: SplitLayout;
  readonly windows: WindowDragBridge | undefined;
  readonly openedDocs: RefObject<Map<string, DocumentHandle>>;
  readonly nextNodeId: () => string;
  readonly fitsBeside: (paneId: string, edge: Edge) => boolean;
  readonly updateLayout: (updater: (current: SplitLayout) => SplitLayout) => void;
}): {
  readonly activeDrag: TabDragPreview | null;
  readonly pointer: DragPointer;
  readonly dropTarget: DropTarget | null;
  readonly beginTabDrag: (paneId: string, tab: Tab, event: ReactPointerEvent<HTMLElement>) => void;
} {
  const roomAt = (target: DropTarget | null, source?: string): DropTarget | null => {
    if (target?.kind !== "pane" || target.zone === "center") return target;
    const moves =
      source !== undefined && findPane(input.layout, source)?.content.tabs.length === 1;

    return moves || input.fitsBeside(target.paneId, target.zone)
      ? target
      : { ...target, zone: "center" };
  };
  const [activeDrag, setActiveDrag] = useState<TabDragPreview | null>(null);
  const [pointer] = useState(() => {
    const listeners = listenerSet();
    let at = { x: 0, y: 0 };

    return {
      get: () => at,
      subscribe: listeners.subscribe,
      move: (x: number, y: number): void => {
        at = { x, y };
        listeners.notify();
      },
    };
  });
  const [localDropTarget, setLocalDropTarget] = useState<DropTarget | null>(null);
  const [remoteDropTarget, setRemoteDropTarget] = useState<DropTarget | null>(null);
  const cancelActiveRef = useRef<(() => void) | null>(null);

  const handleDragHover = useEffectEvent((event: DragHoverEvent | null): void => {
    if (event === null) {
      setRemoteDropTarget(null);

      return;
    }
    const target = roomAt(hitTestStage(event.localX, event.localY));

    setRemoteDropTarget((previous) => (sameDropTarget(previous, target) ? previous : target));
  });

  const handleAcceptTab = useEffectEvent((event: AcceptTabEvent): void => {
    setRemoteDropTarget(null);
    const target = roomAt(hitTestStage(event.localX, event.localY));

    input.updateLayout((current) =>
      applyAcceptedTab(current, target, event.transfer.tab, input.nextNodeId),
    );
  });

  const commitExternalDrop = async (
    dragId: string,
    sourcePaneId: string,
    tab: DocumentTab,
    key: string,
    grabOffset: { readonly x: number; readonly y: number },
  ): Promise<void> => {
    const windows = input.windows;

    if (windows === undefined) return;
    const onlyTab = totalTabCount(input.layout) <= 1;
    let transferredTab: DocumentTab = tab;

    if (tab.kind === "file") {
      const slot = documentSlotKey(sourcePaneId, tab.path);

      await input.openedDocs.current.get(slot)?.flush();
      const cursor = cursorStore.get(slot);

      if (cursor !== undefined) {
        transferredTab = { kind: "file", path: tab.path, line: cursor.line };
      }
    }

    const result = await windows.commitDrop({
      dragId,
      transfer: { folder: input.folder, tab: transferredTab },
      grabOffset,
      onlyTab,
    });

    if (result.outcome === "merged" || result.outcome === "torn-off") {
      input.updateLayout((current) => detachTab(current, sourcePaneId, key));
      if (result.shouldCloseSource === true) windows.closeWindow();
    }
  };

  useMountEffect(() => {
    const unsubscribeDragHover = input.windows?.onDragHover(handleDragHover);
    const unsubscribeAcceptTab = input.windows?.onAcceptTab(handleAcceptTab);

    return () => {
      cancelActiveRef.current?.();
      unsubscribeDragHover?.();
      unsubscribeAcceptTab?.();
    };
  });

  const beginTabDrag = (paneId: string, tab: Tab, event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("[data-tab-close]") !== null) {
      return;
    }

    cancelActiveRef.current?.();

    const startX = event.clientX;
    const startY = event.clientY;
    const pointerId = event.pointerId;
    const targetEl = event.currentTarget;
    const dragId = crypto.randomUUID();
    const key = tabKey(tab);
    const label = tabTitle(tab);
    const windows = tab.kind === "terminal" ? undefined : input.windows;
    const grabOffset = {
      x: Math.round(Math.max(0, Math.min(startX, 360))),
      y: Math.round(Math.max(12, Math.min(startY, 44))),
    };
    const ac = new AbortController();

    let active = false;
    let shown = false;
    let outside = false;
    let externalNotified = false;
    let externalRaf: number | null = null;
    let lastTarget: DropTarget | null = null;

    const cancelExternalRaf = (): void => {
      if (externalRaf !== null) {
        cancelAnimationFrame(externalRaf);
        externalRaf = null;
      }
    };

    const release = (notifyExternalCancel: boolean): void => {
      if (cancelActiveRef.current === cancel) cancelActiveRef.current = null;
      ac.abort();
      cancelExternalRaf();
      if (targetEl.isConnected && targetEl.hasPointerCapture(pointerId)) {
        targetEl.releasePointerCapture(pointerId);
      }
      setActiveDrag(null);
      setLocalDropTarget(null);
      lastTarget = null;
      if (notifyExternalCancel && (externalNotified || outside)) {
        externalNotified = false;
        windows?.dragCancel(dragId);
      }
    };

    const cancel = (): void => release(true);

    cancelActiveRef.current = cancel;

    const onPointerMove = (moveEvent: PointerEvent): void => {
      if (moveEvent.pointerId !== pointerId) return;

      if (!active) {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;

        if (dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) return;
        active = true;
        window.getSelection()?.removeAllRanges();
        if (targetEl.isConnected) {
          try {
            targetEl.setPointerCapture(pointerId);
          } catch {
            void 0;
          }
        }
      }

      const inside = inViewport(moveEvent.clientX, moveEvent.clientY);

      pointer.move(moveEvent.clientX, moveEvent.clientY);

      if (!shown || outside === inside) {
        shown = true;
        outside = !inside;
        setActiveDrag({ dragId, sourcePaneId: paneId, key, tab, label, outsideViewport: outside });
      }

      if (inside) {
        cancelExternalRaf();
        if (externalNotified) {
          externalNotified = false;
          windows?.dragCancel(dragId);
        }
        const nextTarget = roomAt(hitTestStage(moveEvent.clientX, moveEvent.clientY), paneId);

        if (!sameDropTarget(lastTarget, nextTarget)) {
          lastTarget = nextTarget;
          setLocalDropTarget(nextTarget);
        }

        return;
      }

      if (lastTarget !== null) {
        lastTarget = null;
        setLocalDropTarget(null);
      }

      if (windows !== undefined && externalRaf === null) {
        externalRaf = requestAnimationFrame(() => {
          externalRaf = null;
          externalNotified = true;
          windows?.dragMove({ dragId, folder: input.folder, label });
        });
      }
    };

    const onPointerUp = (upEvent: PointerEvent): void => {
      if (upEvent.pointerId !== pointerId) return;
      const wasActive = active;
      const inside = inViewport(upEvent.clientX, upEvent.clientY);
      const finalTarget =
        wasActive && inside ? roomAt(hitTestStage(upEvent.clientX, upEvent.clientY), paneId) : null;
      const hadExternal = externalNotified;

      release(false);
      if (!wasActive) return;

      suppressNextClick();

      if (inside) {
        if (hadExternal) windows?.dragCancel(dragId);
        if (finalTarget !== null) {
          input.updateLayout((current) =>
            applyLocalDrop(current, paneId, key, finalTarget, input.nextNodeId),
          );
        }

        return;
      }

      if (windows !== undefined && tab.kind !== "terminal") {
        void commitExternalDrop(dragId, paneId, tab, key, grabOffset).catch(() => {
          windows?.dragCancel(dragId);
        });
      }
    };

    const onKeyDown = (keyEvent: KeyboardEvent): void => {
      if (keyEvent.key !== "Escape") return;
      if (active) {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
      }
      cancel();
    };

    window.addEventListener("pointermove", onPointerMove, { signal: ac.signal });
    window.addEventListener("pointerup", onPointerUp, { signal: ac.signal });
    window.addEventListener(
      "pointercancel",
      (cancelEvent) => {
        if (cancelEvent.pointerId === pointerId) cancel();
      },
      { signal: ac.signal },
    );
    window.addEventListener("keydown", onKeyDown, { capture: true, signal: ac.signal });
    window.addEventListener("blur", cancel, { signal: ac.signal });
  };

  return {
    activeDrag,
    pointer,
    dropTarget: localDropTarget ?? remoteDropTarget,
    beginTabDrag,
  };
}
