import type { ModelsView, StoreModel } from "../server/client.ts";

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

/** The share of the window the context took, in whole percent; undefined for an empty window. */
export function contextPercent(context: ChatContext): number | undefined {
  return context.window === 0 ? undefined : Math.round((context.tokens / context.window) * 100);
}

/** From this share of the window on, the context reads as a warning: the chat will compact soon. */
export const CONTEXT_WARNING_PERCENT = 80;
