import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { entrySpokenText, strField } from "../presentation.ts";
import type { StepToolData } from "../step-entries.ts";
import { ToolMark, ToolVerb, toolCardStyles } from "./tool-card.tsx";
import { ToolOutcome } from "./tool-line.tsx";

type SecretPhaseKind = "asking" | "saved" | "skipped";

function secretPhase(tool: StepToolData): SecretPhaseKind {
  if (tool.status.tense === "running") return "asking";
  const output = (entrySpokenText(tool.resultEntry) || tool.step.text || "").toLowerCase();

  if (output.includes("dismiss") || output.includes("skip") || output.includes("cancel")) {
    return "skipped";
  }

  return tool.status.tone === "success" ? "saved" : "asking";
}

function secretVerb(phase: SecretPhaseKind): string {
  switch (phase) {
    case "asking":
      return "Waiting for";
    case "saved":
      return "Got";
    case "skipped":
      return "Asked for";
  }
}

export function SecretCallView({ tool }: { readonly tool: StepToolData }): ReactElement {
  const phase = secretPhase(tool);
  const running = tool.status.tense === "running";
  const name = strField(tool.input, "name");
  const label = strField(tool.input, "label") ?? name ?? tool.step.label ?? "";

  return (
    <div {...props(toolCardStyles.line)}>
      <ToolMark icon="key" />
      <ToolVerb running={running}>{secretVerb(phase)}</ToolVerb>
      <span {...props(toolCardStyles.subject)}>{label}</span>
      {phase === "saved" && name !== undefined && (
        <span {...props(toolCardStyles.muted)}>{name}</span>
      )}
      {phase === "skipped" ? (
        <span {...props(toolCardStyles.muted)}>· Dismissed</span>
      ) : (
        <ToolOutcome status={tool.status} />
      )}
    </div>
  );
}
