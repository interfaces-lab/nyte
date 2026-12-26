import type { ChatsBranch, IdEntry } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { turnStyles } from "./user-message.stylex.ts";

export function MessageVersions({
  branch,
  waits,
  onMove,
}: {
  readonly branch: ChatsBranch;
  readonly waits: string | undefined;
  readonly onMove: (entry: IdEntry) => void;
}): ReactElement {
  const step = (
    entry: IdEntry | undefined,
    icon: "chevron-left" | "chevron-right",
    name: string,
  ) => (
    <Button
      variant="ghost"
      size="xs"
      iconOnly
      icon={icon}
      aria-label={name}
      disabled={entry === undefined || waits !== undefined}
      disabledReason={entry === undefined ? undefined : waits}
      onClick={() => {
        if (entry !== undefined) onMove(entry);
      }}
    />
  );

  return (
    <div role="group" aria-label="Message versions" {...props(text.sm, turnStyles.messageControls)}>
      {step(branch.prev, "chevron-left", "Previous Version")}
      <span>{`${String(branch.index)} of ${String(branch.count)}`}</span>
      {step(branch.next, "chevron-right", "Next Version")}
    </div>
  );
}
