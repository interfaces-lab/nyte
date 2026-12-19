import type { EventEmitter } from "node:events";

/**
 * Counts the listeners on an emitter by event, leaving out events with none.
 *
 * Take a count before a piece of main starts and another after it stops. Any event whose count
 * went up has a listener the code didn't remove.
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
