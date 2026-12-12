import { useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { deferredEntries } from "./deferred-entries.ts";
import type { DeferredRuntimes } from "./deferred-entries.ts";
import { listenerSet } from "./listeners.ts";

type DeferredName = keyof DeferredRuntimes;

const published: { [Name in DeferredName]?: DeferredRuntimes[Name] } = {};

const failed = new Set<DeferredName>();

const { subscribe, notify } = listenerSet();

const loading = new Map<DeferredName, Promise<void>>();

export function publishDeferred<Name extends DeferredName>(
  name: Name,
  runtime: DeferredRuntimes[Name],
): void {
  published[name] = runtime;
  failed.delete(name);
  notify();
}

export function readDeferred<Name extends DeferredName>(
  name: Name,
): DeferredRuntimes[Name] | undefined {
  return published[name];
}

export function loadDeferred<Name extends DeferredName>(
  name: Name,
): Promise<DeferredRuntimes[Name]> {
  const ready = readDeferred(name);

  if (ready !== undefined) return Promise.resolve(ready);

  return loadEntry(name).then(() => requirePublished(name));
}

export function useDeferred<Name extends DeferredName>(
  name: Name,
): DeferredRuntimes[Name] | "failed" | undefined {
  return useSyncExternalStore(
    subscribe,
    () => published[name] ?? (failed.has(name) ? "failed" : undefined),
  );
}

export function Deferred<Name extends DeferredName>({
  entry,
  fallback = null,
  children,
}: {
  readonly entry: Name;
  readonly fallback?: ReactNode;
  readonly children: (runtime: DeferredRuntimes[Name]) => ReactNode;
}): ReactNode {
  const runtime = useDeferred(entry);

  useMountEffect(() => {
    void loadDeferred(entry).catch(() => undefined);
  });

  return runtime === undefined || runtime === "failed" ? fallback : children(runtime);
}

function requirePublished<Name extends DeferredName>(name: Name): DeferredRuntimes[Name] {
  const runtime = readDeferred(name);

  if (runtime === undefined) throw new Error(`The ${name} chunk has not published its runtime`);

  return runtime;
}

function loadEntry(name: DeferredName): Promise<void> {
  const started = loading.get(name);

  if (started !== undefined) return started;

  if (failed.delete(name)) notify();
  const pending = injectEntry(name);

  loading.set(name, pending);

  return pending;
}

function injectEntry(name: DeferredName): Promise<void> {
  const fail = (): never => {
    loading.delete(name);
    failed.add(name);
    notify();

    throw new Error(`The ${name} chunk did not load`);
  };

  return deferredEntries[name]().then(() => {
    if (readDeferred(name) === undefined) fail();
  }, fail);
}
