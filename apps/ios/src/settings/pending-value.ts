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
  const settled = pending !== undefined && !Object.is(pending.base, current);
  const shown = pending === undefined || settled ? current : pending.value;

  if (settled) setPending(undefined);

  return {
    shown,
    change: (next, save) => {
      setPending({ value: next, base: current });
      save().catch(() => setPending(undefined));
    },
  };
}
