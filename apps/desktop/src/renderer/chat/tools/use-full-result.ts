import { withWholeResult } from "@nyte-ai/sdk/view";
import type { ToolMessage, ToolPartState } from "@nyte-ai/sdk/view";
import { useEffect, useState } from "react";
import { useTranscriptScope } from "../transcript-context.ts";

export function useFullResult(message: ToolMessage, open: boolean): ToolPartState {
  const scope = useTranscriptScope();
  const [whole, setWhole] = useState<{ readonly id: string; readonly state: ToolPartState }>();
  const reads = open && message.elided === true;
  const result = message.result;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the whole result once the row opens
  useEffect(() => {
    if (!reads || scope === undefined || result === undefined) return;

    void scope.readEntry(result).then(
      (read) => {
        setWhole({ id: message.id, state: withWholeResult(message.state, read) });
      },
      () => undefined,
    );
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a result entry never changes, so its id names the read
  }, [reads, scope, result]);

  return reads && whole?.id === message.id ? whole.state : message.state;
}
