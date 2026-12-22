import type { EventEmitter } from "node:events";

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
