import { useSyncExternalStore } from "react";
import { listenerSet } from "../lib/listener-set.ts";

const AGENT_SURFACE = /^agent:(?<chat>[^:]+):/u;

let working: ReadonlySet<string> = new Set();

const parents = new Map<string, string>();

const listeners = listenerSet();

/** The chats whose run is at work now, so a page their agent drives shows it. */
export function setWorkingChats(next: ReadonlySet<string>): void {
  if (next.size === working.size && [...next].every((chat) => working.has(chat))) return;
  working = next;

  listeners.notify();
}

/**
 * Remembers a side chat's parent. A side chat's agent works while its parent's run waits on it, so
 * its pages show as driven while the parent's run is at work.
 */
export function rememberAgentParent(chat: string, parent: string | undefined): void {
  if (parent === undefined || parents.get(chat) === parent) return;
  parents.set(chat, parent);

  listeners.notify();
}

/** Whether the chat that opened this page, or the parent its side chat works for, has a run at work. */
export function agentDriving(surface: string): boolean {
  const chat = AGENT_SURFACE.exec(surface)?.groups?.["chat"];

  if (chat === undefined) return false;
  const parent = parents.get(chat);

  return working.has(chat) || (parent !== undefined && working.has(parent));
}

/**
 * Whether an agent is driving this page, as {@link agentDriving} decides. Re-renders when a chat's
 * run starts or stops, or a side chat's parent becomes known.
 */
export function useAgentDriving(surface: string): boolean {
  return useSyncExternalStore(
    listeners.subscribe,
    () => agentDriving(surface),
    () => false,
  );
}
