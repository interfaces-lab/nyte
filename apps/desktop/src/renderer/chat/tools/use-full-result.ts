import { withWholeResult } from "@nyte-ai/sdk/view";
import type { ToolPart } from "@nyte-ai/sdk/view";
import { useEffect, useState } from "react";
import { useTranscriptScope } from "../transcript-context.ts";

/** The call with its whole result, read from its entry once `open` when the step clipped it, and the call as given until then. */
export function useFullResult(call: ToolPart, open: boolean): ToolPart {
  const scope = useTranscriptScope();
  const [whole, setWhole] = useState<ToolPart>();
  const reads = open && (call.step?.clipped ?? 0) > 0;
  const result = call.step?.result;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the whole result once the row opens
  useEffect(() => {
    if (!reads || scope === undefined || result === undefined) return;

    void scope.readEntry(result).then(
      (read) => {
        setWhole(withWholeResult(call, read));
      },
      () => undefined,
    );
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a result entry never changes, so its id names the read
  }, [reads, scope, result]);

  return reads && whole?.id === call.id ? whole : call;
}
