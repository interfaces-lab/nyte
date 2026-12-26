import { withWholeResult } from "@nyte-ai/sdk/view";
import type { ToolPart } from "@nyte-ai/sdk/view";
import { useEffect, useState, useSyncExternalStore } from "react";
import { listenerSet } from "../../lib/listener-set.ts";
import { useTranscriptScope } from "../transcript-context.ts";

const cut = new Map<string, () => void>();

const listeners = listenerSet();

function markCut(result: string, retry: (() => void) | undefined): void {
  if (retry === undefined && !cut.has(result)) return;
  if (retry === undefined) cut.delete(result);
  else cut.set(result, retry);
  listeners.notify();
}

/** Reads the rest of a call's output again, while the last read of it failed. */
export function useCutResult(call: ToolPart): (() => void) | undefined {
  const read = (): (() => void) | undefined => cut.get(call.step?.result ?? "");

  return useSyncExternalStore(listeners.subscribe, read, read);
}

export function useFullResult(call: ToolPart, open: boolean): ToolPart {
  const scope = useTranscriptScope();
  const [whole, setWhole] = useState<ToolPart>();
  const [attempt, setAttempt] = useState(0);
  const reads = open && (call.step?.clipped ?? 0) > 0;
  const result = call.step?.result;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the whole result once the row opens, and again when asked after a failure
  useEffect(() => {
    if (!reads || scope === undefined || result === undefined) return undefined;
    let left = false;

    void scope.readEntry(result).then(
      (read) => {
        setWhole(withWholeResult(call, read));
      },
      () => {
        if (!left) markCut(result, () => setAttempt((tried) => tried + 1));
      },
    );

    return () => {
      left = true;
      markCut(result, undefined);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a result entry never changes, so its id names the read
  }, [reads, scope?.chatId, result, attempt]);

  return reads && whole?.id === call.id ? whole : call;
}
