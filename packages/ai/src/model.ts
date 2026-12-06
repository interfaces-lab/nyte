export const MODEL_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type ModelThinkingLevel = (typeof MODEL_THINKING_LEVELS)[number];

export type ThinkingLevel = Exclude<ModelThinkingLevel, "off">;

/** What a model sends for each Nyte thinking level. `null` means the level is not offered. */
export type ThinkingLevelMap = Partial<Record<ModelThinkingLevel, string | null>>;

export const MODEL_MODES = ["fast", "daybreak"] as const;

export type ModelMode = (typeof MODEL_MODES)[number];

/** The wire formats this package speaks. A plugin can add more. */
export type KnownApi = "anthropic-messages" | "openai-responses";

export type Api = KnownApi | (string & {});

export type ProviderId = string;

export type CacheRetention = "none" | "short" | "long";

/** Prompt-cache lifetimes in seconds. */
export type ModelPromptCache = Partial<Record<Exclude<CacheRetention, "none">, number>>;

export interface ModelCostRates {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ModelCostTier extends ModelCostRates {
  inputTokensAbove: number;
}

/** Dollars per million tokens. */
export interface ModelCost extends ModelCostRates {
  tiers?: ModelCostTier[];
}

export interface AnthropicAllowedFallbackModel {
  provider: ProviderId;
  model: string;
  cost: ModelCost;
}

export type SessionAffinityFormat = "openai" | "openai-nosession" | "openrouter";

export interface OpenAIResponsesCompat {
  supportsDeveloperRole?: boolean;
  supportsMidConvoSystemMessages?: boolean;
  sessionAffinityFormat?: SessionAffinityFormat;
  supportsLongCacheRetention?: boolean;
  supportsStrictMode?: boolean;
  supportsOpenAIGrammarTools?: boolean;
  supportsAdditionalTools?: boolean;
  supportsToolSearch?: boolean;
  supportsExplicitPromptCacheMode?: boolean;
}

export interface AnthropicMessagesCompat {
  supportsEagerToolInputStreaming?: boolean;
  supportsLongCacheRetention?: boolean;
  sendSessionAffinityHeaders?: boolean;
  supportsCacheControlOnTools?: boolean;
  supportsTemperature?: boolean;
  forceAdaptiveThinking?: boolean;
  allowEmptySignature?: boolean;
  supportsStrictTools?: boolean;
  supportsMidConvoSystemMessages?: boolean;
  supportsMidConvoToolChanges?: boolean;
  allowedFallbackModels?: AnthropicAllowedFallbackModel[];
  supportsToolReferences?: boolean;
}

/** A model the engine can call: one models.dev entry, read through its provider row and the corrections table. */
export interface Model<TApi extends Api = Api> {
  id: string;
  name: string;
  /** The wire format. */
  api: TApi;
  provider: ProviderId;
  baseUrl: string;
  /** models.dev's family, such as `claude-opus`. */
  family?: string;
  /** models.dev's canonical id, such as `anthropic/claude-opus-5`: the key of the corrections table. */
  canonicalId?: string;
  status?: "alpha" | "beta" | "deprecated";
  /** Set when the provider listed this id and its details were borrowed from `borrowedFrom`. */
  borrowedFrom?: string;
  reasoning: boolean;
  modes?: ModelMode[];
  variant?: { modes: ModelMode[]; base: string };
  thinkingLevelMap?: ThinkingLevelMap;
  /** Price factor per service tier, such as `{ priority: 2, flex: 0.5 }`. */
  serviceTiers?: Partial<Record<string, number>>;
  promptCache?: ModelPromptCache;
  input: ("text" | "image")[];
  cost: ModelCost;
  contextWindow: number;
  maxTokens: number;
  samplingParams?: Record<string, unknown>;
  headers?: Record<string, string>;
  compat?: TApi extends "openai-responses"
    ? OpenAIResponsesCompat
    : TApi extends "anthropic-messages"
      ? AnthropicMessagesCompat
      : never;
}
