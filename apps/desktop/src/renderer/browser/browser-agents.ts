import { useSyncExternalStore } from "react";

const AGENT_SURFACE = /^agent:(?<chat>[^:]+):/u;

let working: ReadonlySet<string> = new Set();

const parents = new Map<string, string>();

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/** The chats whose run is at work now, so a page their agent drives shows it. */
export function setWorkingChats(next: ReadonlySet<string>): void {
  if (next.size === working.size && [...next].every((chat) => working.has(chat))) return;
  working = next;

  for (const listener of listeners) listener();
}

/** A side chat's agent works while its parent's run waits on it; remember the parent to tell. */
export function rememberAgentParent(chat: string, parent: string | undefined): void {
  if (parent === undefined || parents.get(chat) === parent) return;
  parents.set(chat, parent);

  for (const listener of listeners) listener();
}

export function agentChat(surface: string): string | undefined {
  return AGENT_SURFACE.exec(surface)?.groups?.["chat"];
}

/** Whether the chat that opened this page, or the parent its side chat works for, has a run at work. */
export function agentDriving(surface: string): boolean {
  const chat = agentChat(surface);

  if (chat === undefined) return false;
  const parent = parents.get(chat);

  return working.has(chat) || (parent !== undefined && working.has(parent));
}

/** Whether the chat that opened this page has a run at work, the old "agent is driving" mark. */
export function useAgentDriving(surface: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => agentDriving(surface),
    () => false,
  );
}
