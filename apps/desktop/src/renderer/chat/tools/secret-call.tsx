import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { secretRequest, toolFacts } from "@nyte-ai/sdk/view";
import type { ToolMessage } from "@nyte-ai/sdk/view";
import { ToolMark, ToolVerb } from "./tool-card.tsx";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolOutcome } from "./tool-line.tsx";

export function SecretCallView({ message }: { readonly message: ToolMessage }): ReactElement {
  const facts = toolFacts(message);
  const asked = secretRequest(message);

  return (
    <div {...props(toolCardStyles.line)}>
      <ToolMark icon="key" />
      <ToolVerb running={facts.running}>{asked.verb}</ToolVerb>
      <span {...props(toolCardStyles.subject)}>{asked.label}</span>
      {asked.name !== undefined && <span {...props(toolCardStyles.muted)}>{asked.name}</span>}
      {asked.dismissed ? (
        <span {...props(toolCardStyles.muted)}>· Dismissed</span>
      ) : (
        <ToolOutcome status={facts.status} />
      )}
    </div>
  );
}
