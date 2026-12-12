/** Tasks that run one at a time, in the order they were queued. */
export interface Serial {
  /** Runs `task` once every task queued before it has settled. An earlier failure neither skips `task` nor rejects its result. */
  run<T>(task: () => Promise<T>): Promise<T>;
  /** Resolves, never rejects, once every task queued so far has settled. */
  settled(): Promise<void>;
  readonly busy: boolean;
}

export function serial(): Serial {
  let tail: Promise<void> = Promise.resolve();
  let pending = 0;

  const settle = (): void => {
    pending -= 1;
  };

  return {
    run(task) {
      pending += 1;
      const done = tail.then(task);
      tail = done.then(settle, settle);

      return done;
    },
    settled: () => tail,
    get busy() {
      return pending > 0;
    },
  };
}
