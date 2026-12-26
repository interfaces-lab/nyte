import type { IdChat } from "@nyte-ai/sdk/server";
import { useSyncExternalStore } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { Point } from "./drop.ts";
import { listenerSet } from "../lib/listener-set.ts";

export interface ChatDrag {
  readonly chatId: IdChat;
  readonly title: string;
  readonly point: Point;
}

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

const RELEASES = ["pointerup", "pointercancel"] as const;

let pending: Pending | undefined;

let current: ChatDrag | undefined;

let target: ChatDropTarget | undefined;

let swallowClick = false;

const listeners = listenerSet();

function publish(next: ChatDrag | undefined): void {
  current = next;
  target?.hover(next);

  listeners.notify();
}

function allowClicks(): void {
  for (const type of RELEASES) window.removeEventListener(type, allowClicks, true);
  setTimeout(() => {
    swallowClick = false;
  }, 0);
}

function finish(drop: boolean, held = false): void {
  const ended = current;

  window.removeEventListener("pointermove", move, true);
  window.removeEventListener("pointerup", up, true);
  window.removeEventListener("pointercancel", cancel, true);
  window.removeEventListener("keydown", escape, true);
  pending = undefined;

  if (ended === undefined) return;
  swallowClick = true;
  if (held) for (const type of RELEASES) window.addEventListener(type, allowClicks, true);
  else allowClicks();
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
  finish(false, true);
}

export function beginChatDrag(chatId: IdChat, title: string, event: ReactPointerEvent): void {
  if (event.button !== 0 || event.pointerType === "touch" || pending !== undefined) return;
  for (const type of RELEASES) window.removeEventListener(type, allowClicks, true);
  swallowClick = false;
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

export function takeDragClick(): boolean {
  const swallowed = swallowClick;

  swallowClick = false;

  return swallowed;
}

export function acceptChatDrops(next: ChatDropTarget): () => void {
  target = next;

  return () => {
    if (target === next) target = undefined;
  };
}

export function useChatDrag(): ChatDrag | undefined {
  return useSyncExternalStore(
    listeners.subscribe,
    () => current,
    () => undefined,
  );
}
