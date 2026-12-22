import type { ModelsView, StoreModel } from "../server/client.ts";
import { findModel } from "./model-catalog.ts";

export interface ChatContext {
  readonly tokens: number;
  readonly window: number;
}

export function chatContext(
  tokens: number | undefined,
  model: StoreModel | undefined,
  modelsView: ModelsView | undefined,
): ChatContext | undefined {
  const ref = model ?? modelsView?.default.model;

  if (tokens === undefined || ref === undefined) return undefined;
  const window = findModel(modelsView, ref)?.model.context_window;

  return window === undefined ? undefined : { tokens, window };
}

export function contextPercent(context: ChatContext): number | undefined {
  return context.window === 0 ? undefined : Math.round((context.tokens / context.window) * 100);
}

export const CONTEXT_WARNING_PERCENT = 80;
