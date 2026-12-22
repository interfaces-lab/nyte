import { useState } from "react";

interface Pending<T> {
  readonly value: T;
  readonly base: T;
}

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
