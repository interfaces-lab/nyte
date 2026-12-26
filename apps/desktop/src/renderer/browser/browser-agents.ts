import { useSyncExternalStore } from "react";
import { listenerSet } from "../lib/listener-set.ts";

const AGENT_SURFACE = /^agent:(?<chat>[^:]+):/u;

let working: ReadonlySet<string> = new Set();

const parents = new Map<string, string>();

const listeners = listenerSet();

export function setWorkingChats(next: ReadonlySet<string>): void {
  if (next.size === working.size && [...next].every((chat) => working.has(chat))) return;
  working = next;

  listeners.notify();
}

export function rememberAgentParent(chat: string, parent: string | undefined): void {
  if (parent === undefined || parents.get(chat) === parent) return;
  parents.set(chat, parent);

  listeners.notify();
}

export function agentDriving(surface: string, driver?: string): boolean {
  const chat = AGENT_SURFACE.exec(surface)?.groups?.["chat"] ?? driver;

  if (chat === undefined) return false;
  const parent = parents.get(chat);

  return working.has(chat) || (parent !== undefined && working.has(parent));
}

export function useAgentDriving(surface: string, driver: string | undefined): boolean {
  return useSyncExternalStore(
    listeners.subscribe,
    () => agentDriving(surface, driver),
    () => false,
  );
}
