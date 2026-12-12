import type { HeadView } from "@nyte-ai/sdk/client";

/** A streaming frame replaces one live text part. Snapshot changes always take the full path. */
export function updatesLiveText(previous: HeadView, next: HeadView): boolean {
  if (
    next.execution.kind !== "live" ||
    next.execution !== previous.execution ||
    next.turns !== previous.turns ||
    next.queue !== previous.queue ||
    next.leadingPrompt !== previous.leadingPrompt ||
    next.background !== previous.background ||
    next.changes !== previous.changes ||
    next.revision !== previous.revision ||
    next.activation !== previous.activation ||
    next.seenThrough !== previous.seenThrough ||
    next.configuration !== previous.configuration ||
    next.catalog !== previous.catalog ||
    next.parts !== previous.parts ||
    next.messages.length !== previous.messages.length
  ) {
    return false;
  }

  const last = next.messages.length - 1;
  const a = previous.messages[last];
  const b = next.messages[last];
  if (
    !a ||
    !b ||
    a === b ||
    a.kind !== "part" ||
    b.kind !== "part" ||
    a.status.kind !== "live" ||
    b.status.kind !== "live" ||
    a.partKind !== "text" ||
    b.partKind !== "text" ||
    a.id !== b.id ||
    a.turn !== b.turn ||
    a.part !== b.part
  ) {
    return false;
  }

  for (let i = 0; i < last; i++) {
    if (previous.messages[i] !== next.messages[i]) return false;
  }
  return true;
}

/** Only publication is deferred. The SDK has already applied all deltas when read() runs. */
export function chatFrame(
  read: () => void,
  schedule: (callback: () => void) => number = requestAnimationFrame,
  cancel: (frame: number) => void = cancelAnimationFrame,
) {
  let pending: number | undefined;
  const clear = () => {
    if (pending !== undefined) cancel(pending);
    pending = undefined;
  };
  return {
    notify(textOnly: boolean) {
      if (!textOnly) {
        clear();
        read();
      } else if (pending === undefined) {
        pending = schedule(() => {
          pending = undefined;
          read();
        });
      }
    },
    clear,
  };
}
