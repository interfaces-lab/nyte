import { useSyncExternalStore } from "react";
import type { DropPreview, PaneLayoutHandle } from "../layout/pane-layout.tsx";
import type { WorkbenchViewKey, WorkbenchViewState } from "./model.ts";
import { WORKBENCH_CENTER_WIDTH_MIN, workbenchWidthBounds } from "./width.ts";
import { listenerSet } from "../lib/listener-set.ts";

export interface WorkbenchFrame {
  readonly stage: number;
  readonly chatMin: number;
  readonly body: { readonly width: number; readonly height: number } | undefined;
  readonly drop: DropPreview | null;
}

const EMPTY: WorkbenchFrame = Object.freeze({
  stage: 0,
  chatMin: WORKBENCH_CENTER_WIDTH_MIN,
  body: undefined,
  drop: null,
});

const frames = new Map<WorkbenchViewKey, WorkbenchFrame>();

const handles = new Map<WorkbenchViewKey, PaneLayoutHandle>();

const listeners = listenerSet();

export function readFrame(key: WorkbenchViewKey): WorkbenchFrame {
  return frames.get(key) ?? EMPTY;
}

export function updateFrame(key: WorkbenchViewKey, patch: Partial<WorkbenchFrame>): void {
  const current = readFrame(key);
  const next = { ...current, ...patch };

  if (
    next.stage === current.stage &&
    next.chatMin === current.chatMin &&
    next.body?.width === current.body?.width &&
    next.body?.height === current.body?.height &&
    next.drop?.group === current.drop?.group &&
    next.drop?.edge === current.drop?.edge
  ) {
    return;
  }

  frames.set(key, next);

  listeners.notify();
}

export function useWorkbenchFrame(key: WorkbenchViewKey): WorkbenchFrame {
  const read = (): WorkbenchFrame => readFrame(key);

  return useSyncExternalStore(listeners.subscribe, read, read);
}

export function holdLayoutHandle(key: WorkbenchViewKey, handle: PaneLayoutHandle | null): void {
  if (handle === null) handles.delete(key);
  else handles.set(key, handle);
}

export function layoutHandle(key: WorkbenchViewKey): PaneLayoutHandle | undefined {
  return handles.get(key);
}

export function narrowStage(frame: WorkbenchFrame): boolean {
  return frame.stage > 0 && workbenchWidthBounds(frame.stage, frame.chatMin).narrow;
}

export function coversChat(view: WorkbenchViewState, frame: WorkbenchFrame): boolean {
  return view.expanded && (view.maximized || narrowStage(frame));
}
