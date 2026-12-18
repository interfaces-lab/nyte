import { useSyncExternalStore } from "react";

const entries = {
  highlight: () => import("../highlights.ts"),
  mermaid: () => import("./mermaid-render.ts"),
};

type Name = keyof typeof entries;

export type Runtimes = { [Key in Name]: Awaited<ReturnType<(typeof entries)[Key]>> };

const loaders: { [Key in Name]: () => Promise<Runtimes[Key]> } = entries;

const published: { [Key in Name]?: Runtimes[Key] } = {};

const failed = new Set<Name>();

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

export function loadDeferred<Key extends Name>(name: Key): Promise<Runtimes[Key]> {
  const ready = published[name];

  if (ready !== undefined) return Promise.resolve(ready);

  if (failed.delete(name)) notify();

  return loaders[name]().then(
    (runtime) => {
      published[name] = runtime;
      notify();

      return runtime;
    },
    (cause: unknown) => {
      failed.add(name);
      notify();

      throw cause;
    },
  );
}

export function useDeferred<Key extends Name>(name: Key): Runtimes[Key] | "failed" | undefined {
  const read = (): Runtimes[Key] | "failed" | undefined =>
    published[name] ?? (failed.has(name) ? "failed" : undefined);

  return useSyncExternalStore(subscribe, read, read);
}
