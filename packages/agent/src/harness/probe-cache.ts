import type { Listing } from "../providers/provider.ts";
import { untilAborted } from "../read.ts";
import type { Harness, HarnessDetectionResult } from "./harness.ts";

export interface ProbeCache {
  readonly get: (id: string) => HarnessDetectionResult | undefined;
  readonly set: (id: string, result: HarnessDetectionResult) => void;
  readonly notify: () => void;
  readonly probe: (
    harness: Harness,
    signal: AbortSignal,
    options?: { readonly forceReprobe?: boolean },
  ) => Promise<HarnessDetectionResult>;
  readonly list: () => Listing;
  readonly watch: (listener: () => void) => () => void;
  readonly close: () => void;
}

/** Caches harness detection results, coalescing concurrent probes and notifying watchers when the listing changes. */
export function createProbeCache(options: {
  readonly probeItem: (harness: Harness, signal: AbortSignal) => Promise<HarnessDetectionResult>;
  readonly buildListing: (results: ReadonlyMap<string, HarnessDetectionResult>) => Listing;
}): ProbeCache {
  const { probeItem, buildListing } = options;
  const results = new Map<string, HarnessDetectionResult>();
  const inFlightProbes = new Map<string, Promise<HarnessDetectionResult>>();
  const queuedReprobes = new Map<string, Promise<HarnessDetectionResult>>();
  const watchers = new Set<() => void>();
  const shutdownController = new AbortController();

  const notify = (): void => {
    for (const listener of watchers) listener();
  };

  const notifyIfChanged = (previousListingJson: string): void => {
    if (JSON.stringify(buildListing(results)) !== previousListingJson) notify();
  };

  const set = (id: string, result: HarnessDetectionResult): void => {
    const previousListingJson = JSON.stringify(buildListing(results));

    results.set(id, result);
    notifyIfChanged(previousListingJson);
  };

  const startProbe = (harness: Harness): Promise<HarnessDetectionResult> => {
    const promise = probeItem(harness, shutdownController.signal)
      .then((result) => {
        if (!shutdownController.signal.aborted) set(harness.id, result);

        return result;
      })
      .finally(() => {
        if (inFlightProbes.get(harness.id) === promise) inFlightProbes.delete(harness.id);
      });

    inFlightProbes.set(harness.id, promise);

    return promise;
  };

  const probe = (
    harness: Harness,
    signal: AbortSignal,
    probeOptions: { readonly forceReprobe?: boolean } = {},
  ): Promise<HarnessDetectionResult> => {
    signal.throwIfAborted();
    if (shutdownController.signal.aborted) {
      return Promise.reject(new Error("The engine is closing."));
    }

    const inFlight = inFlightProbes.get(harness.id);

    if (inFlight !== undefined) {
      if (probeOptions.forceReprobe !== true) return untilAborted(inFlight, signal);

      let queued = queuedReprobes.get(harness.id);

      if (queued === undefined) {
        queued = inFlight
          .catch(() => undefined)
          .then(() => {
            queuedReprobes.delete(harness.id);
            if (shutdownController.signal.aborted) throw new Error("The engine is closing.");

            return startProbe(harness);
          });
        queuedReprobes.set(harness.id, queued);
      }

      return untilAborted(queued, signal);
    }

    return untilAborted(startProbe(harness), signal);
  };

  return {
    get: (id) => results.get(id),
    set,
    notify,
    probe,
    list: () => buildListing(results),
    watch(listener) {
      watchers.add(listener);

      return () => watchers.delete(listener);
    },
    close() {
      shutdownController.abort();
    },
  };
}
