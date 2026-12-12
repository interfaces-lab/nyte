import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { Icon } from "@nyte-ai/ui/icon";
import { intent } from "@nyte-ai/ui/surface-theme";
import { CONTEXT_WARNING_PERCENT, contextPercent, formatTokens } from "@nyte-ai/sdk/view";
import type { ChatContext } from "@nyte-ai/sdk/view";
import { contextBarStyles } from "./context-bar.stylex.ts";

export type { ChatContext } from "@nyte-ai/sdk/view";

export function ContextMeter({ context }: { readonly context: ChatContext }): ReactElement | null {
  const percent = contextPercent(context);

  if (percent === undefined) return null;

  return (
    <span
      data-context-meter=""
      {...props(contextBarStyles.meter, percent >= CONTEXT_WARNING_PERCENT && intent.warning)}
    >
      <span {...props(contextBarStyles.icon)}>
        <Icon name="ruler" size="xs" />
      </span>
      <span {...props(contextBarStyles.meterValue)}>{`${String(percent)}% used`}</span>
      <span {...props(contextBarStyles.meterDetail)}>
        {`${formatTokens(context.tokens)} / ${formatTokens(context.window)}`}
      </span>
    </span>
  );
}
