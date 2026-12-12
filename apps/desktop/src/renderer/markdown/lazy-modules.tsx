import { useSyncExternalStore } from "react";
import { listenerSet } from "../lib/listener-set.ts";

const entries = {
  highlight: () => import("./highlight-code.ts"),
  mermaid: () => import("./mermaid-render.ts"),
  pdf: () => import("../editor/pdf/pdf.deferred.ts"),
  images: () => import("../images/image-viewer.deferred.tsx"),
};

type DeferredName = keyof typeof entries;

export type DeferredRuntimes = {
  [Name in DeferredName]: Awaited<ReturnType<(typeof entries)[Name]>>;
};

const loaders: { [Name in DeferredName]: () => Promise<DeferredRuntimes[Name]> } = entries;

const published: { [Name in DeferredName]?: DeferredRuntimes[Name] } = {};

const failed = new Set<DeferredName>();

const { subscribe, notify } = listenerSet();

export function loadDeferred<Name extends DeferredName>(
  name: Name,
): Promise<DeferredRuntimes[Name]> {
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

export function useDeferred<Name extends DeferredName>(
  name: Name,
): DeferredRuntimes[Name] | "failed" | undefined {
  const read = (): DeferredRuntimes[Name] | "failed" | undefined =>
    published[name] ?? (failed.has(name) ? "failed" : undefined);

  return useSyncExternalStore(subscribe, read, read);
}
