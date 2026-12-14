import type { ToolMessage, ToolPartState } from "@nyte-ai/sdk/view";
import { useEffect, useState } from "react";
import { useTranscriptScope } from "../transcript-context.ts";

/** A call's input, read whole from its entry once `reads` when the step left it out as too long. */
export function useFullInput(message: ToolMessage, reads: boolean): ToolPartState["args"] {
  const scope = useTranscriptScope();
  const [whole, setWhole] = useState<ToolPartState["args"]>(null);
  const args = message.state.args;
  const entry = message.entry;
  const missing = reads && args === null;
  const call = message.state.call.replace(/^call:/u, "");

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the whole input once the row needs it
  useEffect(() => {
    if (!missing || scope === undefined || entry === undefined) return;

    void scope.readEntry(entry).then(
      (held) => {
        const part = held.message.parts.find(
          (made) => made.type === "tool_call" && made.id === call,
        );

        if (part?.input !== undefined) setWhole(part.input);
      },
      () => undefined,
    );
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- an entry never changes, so its id names the read
  }, [missing, scope, entry]);

  return args ?? whole;
}
