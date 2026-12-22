export interface Serial {
  run<T>(task: () => Promise<T>): Promise<T>;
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
