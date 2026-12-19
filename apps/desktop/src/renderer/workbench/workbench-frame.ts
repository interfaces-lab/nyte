import { useSyncExternalStore } from "react";
import type { DropPreview, PaneLayoutHandle } from "../layout/pane-layout.tsx";
import type { WorkbenchViewKey, WorkbenchViewState } from "./model.ts";
import { WORKBENCH_CENTER_WIDTH_MIN, workbenchWidthBounds } from "./width.ts";
import { listenerSet } from "../lib/listener-set.ts";

/**
 * What a folder's workbench measures and draws on screen, kept beside its view: the stage's width,
 * the body's size, and a tab dragged over the body. None of it is saved; it follows the window.
 */
export interface WorkbenchFrame {
  /** The stage's width in pixels; 0 before it has been measured. */
  readonly stage: number;
  /** The narrowest the chat beside the workbench gets: its pane layout's minimum width. */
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

/** Merges `patch` into a folder's frame and tells its readers, unless nothing changed. */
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

/** A folder's frame, re-rendering when it changes. */
export function useWorkbenchFrame(key: WorkbenchViewKey): WorkbenchFrame {
  const read = (): WorkbenchFrame => readFrame(key);

  return useSyncExternalStore(listeners.subscribe, read, read);
}

/** Keeps the body's layout handle, so a command outside it can focus a pane's content. */
export function holdLayoutHandle(key: WorkbenchViewKey, handle: PaneLayoutHandle | null): void {
  if (handle === null) handles.delete(key);
  else handles.set(key, handle);
}

export function layoutHandle(key: WorkbenchViewKey): PaneLayoutHandle | undefined {
  return handles.get(key);
}

/** The stage is too narrow for the chat and the workbench side by side. */
export function narrowStage(frame: WorkbenchFrame): boolean {
  return frame.stage > 0 && workbenchWidthBounds(frame.stage, frame.chatMin).narrow;
}

/** The open workbench takes the whole stage: maximized, or with no room for the chat beside it. */
export function coversChat(view: WorkbenchViewState, frame: WorkbenchFrame): boolean {
  return view.expanded && (view.maximized || narrowStage(frame));
}
