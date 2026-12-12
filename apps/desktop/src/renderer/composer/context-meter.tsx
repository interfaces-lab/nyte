import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { ModelsView, StoreModel } from "@nyte-ai/sdk/server";
import { Icon } from "@nyte-ai/ui/icon";
import { intent } from "@nyte-ai/ui/surface-theme";
import { formatTokens } from "@nyte-ai/sdk/view";
import { contextBarStyles } from "./context-bar.stylex.ts";

/** How much of its model's context window the chat's latest response took. */
export interface ChatContext {
  readonly tokens: number;
  readonly window: number;
}

/**
 * The chat's context against its model's window: `ChatHeader.context` from `turns.watch` and the
 * model's `context_window` from `models.watch`, the chat's own model or the server's default.
 */
export function chatContext(
  tokens: number | undefined,
  model: StoreModel | undefined,
  modelsView: ModelsView | undefined,
): ChatContext | undefined {
  const ref = model ?? modelsView?.default.model;

  if (tokens === undefined || ref === undefined) return undefined;
  const window = modelsView?.providers
    .find((provider) => provider.id === ref.provider)
    ?.models.find((option) => option.id === ref.id)?.context_window;

  return window === undefined ? undefined : { tokens, window };
}

export function ContextMeter({ context }: { readonly context: ChatContext }): ReactElement | null {
  const percent =
    context.window === 0 ? undefined : Math.round((context.tokens / context.window) * 100);

  if (percent === undefined) return null;

  return (
    <span data-context-meter="" {...props(contextBarStyles.meter, percent >= 80 && intent.warning)}>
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
