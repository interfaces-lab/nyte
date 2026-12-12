import { useState } from "react";

interface Pending<T> {
  readonly value: T;
  readonly base: T;
}

/**
 * A control's value while its change is on the way: what was chosen, until the server's watch
 * sends a new value or the change fails.
 */
export function usePendingValue<T>(current: T): {
  readonly shown: T;
  readonly change: (next: T, save: () => Promise<unknown>) => void;
} {
  const [pending, setPending] = useState<Pending<T>>();
  const shown = pending !== undefined && Object.is(pending.base, current) ? pending.value : current;

  return {
    shown,
    change: (next, save) => {
      setPending({ value: next, base: current });
      save().catch(() => setPending(undefined));
    },
  };
}
