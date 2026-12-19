import { useSyncExternalStore } from "react";

const entries = {
  highlight: () => import("../highlights.ts"),
  mermaid: () => import("./mermaid-render.ts"),
};

type Name = keyof typeof entries;

/** The modules `Markdown` loads only when a message first needs them, by name. */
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

/**
 * Loads a deferred module once and shares it with every caller. A failed load rejects, marks the
 * module as failed for {@linkcode useDeferred}, and is tried again on the next call.
 */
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

/**
 * Reads a deferred module without loading it. It returns the module once {@linkcode loadDeferred}
 * has it, `"failed"` after a load fails, and `undefined` before then, and it re-renders when that
 * changes.
 */
export function useDeferred<Key extends Name>(name: Key): Runtimes[Key] | "failed" | undefined {
  const read = (): Runtimes[Key] | "failed" | undefined =>
    published[name] ?? (failed.has(name) ? "failed" : undefined);

  return useSyncExternalStore(subscribe, read, read);
}
