/** Nyte's thinking levels, from none to the most. */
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

/** What a model sends for each Nyte thinking level. `null` means the level is not offered. */
export type ThinkingLevelMap = Readonly<Partial<Record<ThinkingLevel, string | null>>>;

/** The modes a model can run in besides its default: priority processing, or OpenAI's Daybreak. */
export const MODEL_MODES = ["fast", "daybreak"] as const;

export type Mode = (typeof MODEL_MODES)[number];

/** The wire formats Nyte's clients speak. */
export const APIS = ["anthropic-messages", "openai-responses", "openai-completions"] as const;

export type Api = (typeof APIS)[number];

/** Dollars per million tokens. */
export interface TokenRates {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

/** The rates a request pays once its input is over `inputTokensAbove`. */
export interface ModelCostTier extends TokenRates {
  readonly inputTokensAbove: number;
}

/** A model's rates, with the tiers that replace them for long inputs. */
export interface ModelCost extends TokenRates {
  readonly tiers?: readonly ModelCostTier[];
}

/**
 * A model Nyte can call, as the catalog publishes it and a client runs it: one models.dev entry
 * read through its provider row, with Nyte's and then the owner's `models.json` applied.
 */
export interface Model {
  readonly id: string;
  readonly name: string;
  /** The wire format. */
  readonly api: Api;
  readonly provider: string;
  readonly baseUrl: string;
  /** models.dev's family, such as `claude-opus`. */
  readonly family?: string;
  /** models.dev's canonical ID, such as `anthropic/claude-opus-5`. */
  readonly canonicalId?: string;
  /** Such as `beta` or `deprecated`. */
  readonly status?: string;
  readonly reasoning: boolean;
  readonly modes?: readonly Mode[];
  readonly thinkingLevelMap?: ThinkingLevelMap;
  /** Price factor per service tier, such as `{ priority: 2, flex: 0.5 }`. */
  readonly serviceTiers?: Readonly<Record<string, number>>;
  /** Prompt-cache lifetimes in seconds. */
  readonly promptCache?: { readonly short?: number; readonly long?: number };
  readonly input: readonly ("text" | "image")[];
  readonly cost: ModelCost;
  readonly contextWindow: number;
  readonly maxTokens: number;
  /** Sent in every request's body, such as `temperature`. */
  readonly samplingParams?: Readonly<Record<string, unknown>>;
  /** Sent with every request; a value is resolved as `models.json` describes. */
  readonly headers?: Readonly<Record<string, string>>;
  /** What the provider's endpoint does differently from the wire format's own, by flag. */
  readonly compat?: Readonly<Record<string, unknown>>;
}
