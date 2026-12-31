import { isDeepStrictEqual } from "node:util";
import { errorMessage, untilAborted } from "../read.ts";
import type { DetectOptions, Harness, HarnessDetectionResult } from "./harness.ts";

interface Probe {
  readonly current: Promise<HarnessDetectionResult>;
  next?: PromiseWithResolvers<HarnessDetectionResult>;
}

/** Shares each agent's detection and queues one fresh check for changes made while it runs. */
export function createProbeCache(options: DetectOptions) {
  const results = new Map<string, HarnessDetectionResult>();
  const running = new Map<string, Probe>();
  const watchers = new Set<() => void>();

  function notify() {
    for (const listener of watchers) listener();
  }

  function set(id: string, result: HarnessDetectionResult) {
    const previous = results.get(id);
    results.set(id, result);
    if (!isDeepStrictEqual(visible(previous), visible(result))) notify();
  }

  async function detect(harness: Harness): Promise<HarnessDetectionResult> {
    const result = await harness
      .detect(options)
      .catch((error: unknown): HarnessDetectionResult => ({
        kind: "unavailable",
        unavailableReason: `${harness.name} couldn't be started: ${errorMessage(error)}`,
      }));
    if (!options.signal.aborted) {
      if (result.kind !== "ready") {
        options.log(`${harness.name} has no models: ${result.unavailableReason}`);
      }
      set(harness.id, result);
    }
    return result;
  }

  function request(
    harness: Harness,
    when: "current" | "next" = "current",
  ): Promise<HarnessDetectionResult> {
    if (options.signal.aborted) return Promise.reject(new Error("The engine is closing."));
    const active = running.get(harness.id);
    if (active) {
      if (when === "current") return active.current;
      active.next ??= Promise.withResolvers<HarnessDetectionResult>();
      return active.next.promise;
    }
    const probe: Probe = {
      current: detect(harness).finally(() => {
        running.delete(harness.id);
        if (probe.next) probe.next.resolve(request(harness));
      }),
    };
    running.set(harness.id, probe);
    return probe.current;
  }

  return {
    get: (id: string) => results.get(id),
    set,
    notify,
    watch(listener: () => void) {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
    probe(harness: Harness, signal: AbortSignal, when?: "current" | "next") {
      signal.throwIfAborted();
      return untilAborted(request(harness, when), signal);
    },
  };
}

function visible(result: HarnessDetectionResult | undefined) {
  switch (result?.kind) {
    case undefined:
    case "unavailable":
      return undefined;
    case "problem":
      return { kind: result.kind, message: result.unavailableReason };
    case "signed_out":
    case "plan_required":
      return { kind: "signed_out", accounts: result.accounts ?? [] } as const;
    case "ready":
      return {
        kind: result.kind,
        models: result.models,
        accounts: result.accounts ?? [],
        limits: result.limits,
      };
  }
}
