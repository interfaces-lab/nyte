export const SETTLE_MS = 60_000;

export const RETRY_MS = 60 * 60_000;

export function autoRelaunch(ports: {
  readonly blocker: () => string | undefined;
  readonly relaunch: () => void;
  readonly waiting: (blocker: string) => void;
}): () => void {
  let clearSince: number | undefined;
  let last: string | undefined;
  let notBefore = 0;

  return () => {
    const blocker = ports.blocker();

    if (blocker !== undefined) {
      clearSince = undefined;
      if (blocker !== last) ports.waiting(blocker);
      last = blocker;

      return;
    }
    last = undefined;
    const at = Date.now();

    clearSince ??= at;
    if (at - clearSince < SETTLE_MS || at < notBefore) return;
    notBefore = at + RETRY_MS;
    clearSince = undefined;
    ports.relaunch();
  };
}
