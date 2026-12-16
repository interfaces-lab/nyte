import type { ApiJSONObject, StoreFailure, StoreThinking } from "@nyte-ai/sdk/server";
import { pickThinking, THINKING_LEVELS } from "../thinking.ts";

export type Api = "anthropic-messages" | "openai-responses" | "openai-completions";

export const APIS: readonly Api[] = [
  "anthropic-messages",
  "openai-responses",
  "openai-completions",
];

export const OPENAI_ORIGINATOR = "nyte";

export type Mode = "fast" | "daybreak";

export const MODES: readonly Mode[] = ["fast", "daybreak"];

export interface TokenRates {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export interface ModelPricing extends TokenRates {
  readonly tiers?: readonly (TokenRates & { readonly inputTokensAbove: number })[];
}

export type ThinkingLevelMap = Readonly<Partial<Record<StoreThinking, string | null>>>;

/** The compatibility flags the wires read. The model catalog's cache keeps only these. */
export const COMPAT_KEYS = [
  "forceAdaptiveThinking",
  "maxTokensField",
  "promptCacheKeyMode",
  "requiresNonNullAssistantContent",
  "requiresToolResultName",
  "sessionAffinityFormat",
  "supportsCacheControlOnTools",
  "supportsDeveloperRole",
  "supportsEagerToolInputStreaming",
  "supportsFinishReason",
  "supportsMaxOutputTokens",
  "supportsReasoningEffort",
  "supportsUsageInStreaming",
] as const;

type Compat = Readonly<Partial<Record<(typeof COMPAT_KEYS)[number], unknown>>>;

export interface Model {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly api: Api;
  readonly baseUrl: string;
  readonly reasoning: boolean;
  readonly thinkingLevels?: ThinkingLevelMap;
  readonly images: boolean;
  readonly cost: ModelPricing;
  readonly contextWindow: number;
  readonly maxTokens: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly compat?: Compat;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly modes?: readonly Mode[];
  readonly serviceTiers?: Readonly<Record<string, number>>;
  readonly status?: string;
}

export interface TextPart {
  readonly type: "text";
  readonly text: string;
  readonly signature?: string;
}

export interface ImagePart {
  readonly type: "image";
  readonly mime: string;
  readonly base64: string;
}

export interface ThinkingPart {
  readonly type: "thinking";
  readonly text: string;
  readonly signature?: string;
  readonly redacted?: boolean;
}

export interface ToolCallPart {
  readonly type: "tool_call";
  readonly id: string;
  readonly name: string;
  readonly input: ApiJSONObject;
  readonly inputError?: string;
  readonly signature?: string;
}

export interface UserMessage {
  readonly role: "user";
  readonly content: readonly (TextPart | ImagePart)[];
}

export interface ToolResultMessage {
  readonly role: "tool";
  readonly call: string;
  readonly name: string;
  readonly content: readonly (TextPart | ImagePart)[];
  readonly failed: boolean;
}

export type StopReason = "stop" | "length" | "tool_use" | "error" | "aborted";

export interface Usage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cost: number;
}

export const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };

export interface Failure {
  readonly class: StoreFailure;
  readonly message: string;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly resetsAt?: number;
}

export interface AssistantMessage {
  readonly role: "assistant";
  readonly content: readonly (TextPart | ThinkingPart | ToolCallPart)[];
  readonly provider: string;
  readonly api: string;
  readonly model: string;
  readonly usage: Usage;
  readonly stop: StopReason;
  readonly failure?: Failure;
}

export type Message = UserMessage | AssistantMessage | ToolResultMessage;

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly input: ApiJSONObject;
}

export interface ModelRequest {
  readonly system: string;
  readonly messages: readonly Message[];
  readonly tools: readonly Tool[];
  readonly thinking?: StoreThinking;
  readonly modes?: readonly Mode[];
  readonly session?: string;
  readonly maxTokens?: number;
}

export type Auth =
  | {
      readonly via: "api_key";
      readonly key: string;
      readonly bearer?: boolean;
      readonly headers: Readonly<Record<string, string>>;
    }
  | {
      readonly via: "oauth";
      readonly key: string;
      readonly account?: string;
      readonly headers: Readonly<Record<string, string>>;
    };

export type DeltaHandler = (kind: "text" | "thinking", index: number, text: string) => void;

export type Wire = (
  model: Model,
  request: ModelRequest,
  auth: Auth,
  signal: AbortSignal,
  onDelta?: DeltaHandler,
) => Promise<AssistantMessage>;

export function extractText(
  content: readonly (TextPart | ImagePart | ThinkingPart | ToolCallPart)[],
  separator = "",
): string {
  return content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(separator);
}

export function supportedThinkingLevels(
  model: Pick<Model, "reasoning" | "thinkingLevels">,
): StoreThinking[] {
  if (!model.reasoning) return [];
  const levels = model.thinkingLevels ?? {};
  return THINKING_LEVELS.filter((level) =>
    level === "xhigh" || level === "max"
      ? typeof levels[level] === "string"
      : levels[level] !== null,
  );
}

export function resolveThinkingEffort(
  model: Pick<Model, "reasoning" | "thinkingLevels">,
  level: StoreThinking | undefined,
): string | undefined {
  if (!model.reasoning) return undefined;
  const levels = model.thinkingLevels ?? {};
  if (level === undefined || level === "off") {
    return typeof levels.off === "string" ? levels.off : undefined;
  }
  const picked = pickThinking(
    level,
    supportedThinkingLevels(model).filter((each) => each !== "off"),
  );
  return picked === undefined ? undefined : (levels[picked] ?? picked);
}

export function calculateUsageCost(
  model: Pick<Model, "cost" | "serviceTiers">,
  tokens: Omit<Usage, "cost">,
  serviceTier?: string,
): Usage {
  const totalInputTokens = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  const tier = (model.cost.tiers ?? [])
    .filter((each) => totalInputTokens > each.inputTokensAbove)
    .toSorted((left, right) => right.inputTokensAbove - left.inputTokensAbove)[0];
  const rates: TokenRates = tier ?? model.cost;
  const multiplier = serviceTier === undefined ? 1 : (model.serviceTiers?.[serviceTier] ?? 1);
  const dollars =
    (tokens.input * rates.input +
      tokens.output * rates.output +
      tokens.cacheRead * rates.cacheRead +
      tokens.cacheWrite * rates.cacheWrite) /
    1_000_000;
  return { ...tokens, cost: dollars * multiplier };
}
