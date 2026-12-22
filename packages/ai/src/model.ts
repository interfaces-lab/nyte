export const MODEL_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

type ThinkingLevel = (typeof MODEL_THINKING_LEVELS)[number];

export type ThinkingLevelMap = Readonly<Partial<Record<ThinkingLevel, string | null>>>;

export const MODEL_MODES = ["fast", "daybreak"] as const;

export type Mode = (typeof MODEL_MODES)[number];

export const APIS = ["anthropic-messages", "openai-responses", "openai-completions"] as const;

export type Api = (typeof APIS)[number];

export interface TokenRates {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export interface ModelCostTier extends TokenRates {
  readonly inputTokensAbove: number;
}

export interface ModelCost extends TokenRates {
  readonly tiers?: readonly ModelCostTier[];
}

export interface Model {
  readonly id: string;
  readonly name: string;
  readonly api: Api;
  readonly provider: string;
  readonly baseUrl: string;
  readonly family?: string;
  readonly canonicalId?: string;
  readonly status?: string;
  readonly reasoning: boolean;
  readonly modes?: readonly Mode[];
  readonly thinkingLevelMap?: ThinkingLevelMap;
  readonly serviceTiers?: Readonly<Record<string, number>>;
  readonly promptCache?: { readonly short?: number; readonly long?: number };
  readonly input: readonly ("text" | "image")[];
  readonly cost: ModelCost;
  readonly contextWindow: number;
  readonly maxTokens: number;
  readonly samplingParams?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly compat?: Readonly<Record<string, unknown>>;
}
