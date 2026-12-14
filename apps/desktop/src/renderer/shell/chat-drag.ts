import type { IdChat } from "@nyte-ai/sdk/server";
import { useSyncExternalStore } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { Point } from "../layout/drop.ts";

/** A chat being dragged from the sidebar: what it is and where the pointer is. */
export interface ChatDrag {
  readonly chatId: IdChat;
  readonly title: string;
  readonly point: Point;
}

/** Where a dragged chat can land: the chat panes of the tab on screen. */
export interface ChatDropTarget {
  readonly hover: (drag: ChatDrag | undefined) => void;
  readonly drop: (drag: ChatDrag) => void;
}

interface Pending {
  readonly chatId: IdChat;
  readonly title: string;
  readonly pointerId: number;
  readonly origin: Point;
}

const THRESHOLD = 4;

let pending: Pending | undefined;

let current: ChatDrag | undefined;

let target: ChatDropTarget | undefined;

let swallowClick = false;

const listeners = new Set<() => void>();

function publish(next: ChatDrag | undefined): void {
  current = next;
  target?.hover(next);

  for (const listener of listeners) listener();
}

function finish(drop: boolean): void {
  const ended = current;

  window.removeEventListener("pointermove", move, true);
  window.removeEventListener("pointerup", up, true);
  window.removeEventListener("pointercancel", cancel, true);
  window.removeEventListener("keydown", escape, true);
  pending = undefined;

  if (ended === undefined) return;
  swallowClick = true;
  setTimeout(() => {
    swallowClick = false;
  }, 0);
  publish(undefined);

  if (drop) target?.drop(ended);
}

function move(event: PointerEvent): void {
  if (pending === undefined || event.pointerId !== pending.pointerId) return;
  const point = { x: event.clientX, y: event.clientY };

  if (
    current === undefined &&
    Math.hypot(point.x - pending.origin.x, point.y - pending.origin.y) < THRESHOLD
  ) {
    return;
  }

  event.preventDefault();
  publish({ chatId: pending.chatId, title: pending.title, point });
}

function up(event: PointerEvent): void {
  if (pending === undefined || event.pointerId !== pending.pointerId) return;
  finish(true);
}

function cancel(): void {
  finish(false);
}

function escape(event: KeyboardEvent): void {
  if (event.key !== "Escape" || current === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  finish(false);
}

/**
 * Starts watching a press on a chat's row: past a few pixels of movement it becomes a drag of that
 * chat, which the chat panes preview and take on release. Escape cancels. A mouse or a pen only:
 * a finger on the list scrolls it.
 */
export function beginChatDrag(chatId: IdChat, title: string, event: ReactPointerEvent): void {
  if (event.button !== 0 || event.pointerType === "touch" || pending !== undefined) return;
  pending = {
    chatId,
    title,
    pointerId: event.pointerId,
    origin: { x: event.clientX, y: event.clientY },
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", cancel, true);
  window.addEventListener("keydown", escape, true);
}

/** True once, for the click that ends a drag, so the row it started on doesn't also open. */
export function takeDragClick(): boolean {
  const swallowed = swallowClick;

  swallowClick = false;

  return swallowed;
}

/** Makes `next` the place drags land; one at a time, the chat panes on screen. */
export function acceptChatDrops(next: ChatDropTarget): () => void {
  target = next;

  return () => {
    if (target === next) target = undefined;
  };
}

export function useChatDrag(): ChatDrag | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    () => current,
    () => undefined,
  );
}
