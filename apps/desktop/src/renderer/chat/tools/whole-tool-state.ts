import type { ToolMessage } from "../presentation.ts";
import type { ToolOutcome, ToolPartState } from "../step-messages.ts";
import { useEffect, useState } from "react";
import { useTranscriptScope } from "../transcript-scope.ts";

function wholeOutcome(outcome: ToolOutcome, text: string): ToolOutcome {
  switch (outcome.kind) {
    case "ok":
      return { kind: "ok", content: text === "" ? [] : [{ kind: "text", text }] };
    case "failed":
      return { kind: "failed", message: text };
    case "rejected":
      return { kind: "rejected", reason: text };
    case "stopped":
    case "interrupted":
      return outcome;
  }
}

export function useWholeToolState(message: ToolMessage, open: boolean): ToolPartState {
  const scope = useTranscriptScope();
  const [whole, setWhole] = useState<ToolPartState>();
  const reads = open && message.elided === true;
  const result = message.result;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the whole result once the row opens
  useEffect(() => {
    if (!reads || scope === undefined || result === undefined) return;
    let current = true;

    void scope.readEntry(result).then(
      (read) => {
        const state = message.state;

        if (!current || state.phase !== "settled") return;
        const text = read.message.parts
          .flatMap((part) => (part.type === "text" && part.text !== undefined ? [part.text] : []))
          .join("\n\n");

        setWhole({ ...state, outcome: wholeOutcome(state.outcome, text) });
      },
      () => undefined,
    );

    return () => {
      current = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a result entry never changes, so its id names the read
  }, [reads, scope, result]);

  return reads && whole?.call === message.state.call ? whole : message.state;
}
