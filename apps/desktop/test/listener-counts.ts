import type { EventEmitter } from "node:events";

/**
 * The listeners on an emitter, by event, leaving out events with none: compare a count taken
 * before a piece of main runs with one after it lets go, and an event it didn't clean up shows.
 */
export function listenerCounts(
  emitter: Pick<EventEmitter, "eventNames" | "listenerCount">,
): Record<string, number> {
  return Object.fromEntries(
    emitter
      .eventNames()
      .map((name) => [String(name), emitter.listenerCount(name)] as const)
      .filter(([, count]) => count > 0),
  );
}
