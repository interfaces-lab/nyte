import { MODEL_THINKING_LEVELS } from "@nyte-ai/ai/model";
import type { Mode, Model, ModelCostTier } from "@nyte-ai/ai/model";
import type {
  ApiJSONObject,
  ExtensionsTool,
  StoreFailure,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { pickThinking } from "../thinking.ts";

/** Client name sent with OpenAI requests and sign-in. */
export const OPENAI_ORIGINATOR = "nyte";

/** Provider options kept when caching the downloaded catalog. */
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

/** Message text and any signature required to replay it. */
export interface TextPart {
  readonly type: "text";
  readonly text: string;
  readonly signature?: string;
}

/** An image sent to the provider as base64. */
export interface ImagePart {
  readonly type: "image";
  readonly mime: string;
  readonly base64: string;
}

interface ThinkingPart {
  readonly type: "thinking";
  readonly text: string;
  readonly signature?: string;
  readonly redacted?: boolean;
}

/** A requested tool call, including a parse error when its input must be refused. */
export interface ToolCallPart {
  readonly type: "tool_call";
  readonly id: string;
  readonly name: string;
  readonly input: ApiJSONObject;
  readonly inputError?: string;
  readonly signature?: string;
}

/** An owner's message or a summary used to continue a chat. */
export interface UserMessage {
  readonly role: "user";
  readonly content: readonly (TextPart | ImagePart)[];
}

/** The answer to one call, with its images and outcome. */
export interface ToolResultMessage {
  readonly role: "tool";
  readonly call: string;
  readonly name: string;
  readonly content: readonly (TextPart | ImagePart)[];
  readonly failed: boolean;
}

/** A length stop makes every call in the reply unsafe to run. */
export type StopReason = "stop" | "length";

interface Usage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cost: number;
}

/** Token counts for a message with no reported usage. */
export const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };

/** A provider failure with any retry or quota timing it supplied. */
export interface Failure {
  readonly class: StoreFailure;
  readonly message: string;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly resetsAt?: number;
}

/** A model reply with its origin, usage and completion status. */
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

/** One entry in a provider transcript. */
export type Message = UserMessage | AssistantMessage | ToolResultMessage;

/** Only the callable schema goes to the provider. */
export type Tool = Readonly<Pick<ExtensionsTool, "name" | "description" | "input">>;

/** The transcript, instructions and tools for one request. */
export interface ModelRequest {
  readonly system: string;
  readonly messages: readonly Message[];
  readonly tools: readonly Tool[];
  readonly thinking?: StoreThinking;
  readonly modes?: readonly Mode[];
  readonly session?: string;
  readonly maxTokens?: number;
}

/** Per-request headers and the credential selected for this provider. */
export type Auth = {
  readonly key: string;
  readonly headers: Readonly<Record<string, string>>;
} & (
  | { readonly via: "api_key"; readonly bearer?: boolean }
  | { readonly via: "oauth"; readonly account?: string }
);

/** A tool's name arrives before its arguments. Text items keep a single ID across fragments. */
export type Delta =
  | { readonly kind: "text" | "thinking"; readonly id: string; readonly text: string }
  | { readonly kind: "tool"; readonly id: string; readonly name: string; readonly text: "" }
  | {
      readonly kind: "tool_input";
      readonly id: string;
      readonly name: string;
      readonly text: string;
    };

/** Reports a fragment of the provider's reply. */
export type DeltaHandler = (delta: Delta) => void;

/** Sends a single model request and reports its streamed parts. */
export type Wire = (
  model: Model,
  request: ModelRequest,
  auth: Auth,
  signal: AbortSignal,
  onDelta?: DeltaHandler,
) => Promise<AssistantMessage>;

/** Joins only the visible text in a message. */
export function extractText(
  content: readonly (TextPart | ImagePart | ThinkingPart | ToolCallPart)[],
  separator = "",
): string {
  return content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(separator);
}

/** Lists the levels enabled for a model, in preference order. */
export function supportedThinkingLevels(model: Pick<Model, "reasoning" | "thinkingLevelMap">) {
  if (!model.reasoning) return [];
  const levels = model.thinkingLevelMap ?? {};
  return MODEL_THINKING_LEVELS.filter((level) =>
    level === "xhigh" || level === "max" ? levels[level] != null : levels[level] !== null,
  );
}

/** Maps a chat setting to the nearest effort the provider accepts. */
export function resolveThinkingEffort(
  model: Pick<Model, "reasoning" | "thinkingLevelMap">,
  level: StoreThinking | undefined,
): string | undefined {
  if (!model.reasoning) return undefined;
  const levels = model.thinkingLevelMap ?? {};
  if (level === undefined || level === "off") return levels.off ?? undefined;
  const picked = pickThinking(
    level,
    supportedThinkingLevels(model).filter((each) => each !== "off"),
  );
  return picked && (levels[picked] ?? picked);
}

/** Applies the highest eligible input tier and the provider's service multiplier. */
export function calculateUsageCost(
  model: Pick<Model, "cost" | "serviceTiers">,
  tokens: Omit<Usage, "cost">,
  serviceTier?: string,
): Usage {
  const totalInputTokens = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  let tier: ModelCostTier | undefined;
  for (const candidate of model.cost.tiers ?? []) {
    if (candidate.inputTokensAbove >= totalInputTokens) continue;
    if (!tier || candidate.inputTokensAbove > tier.inputTokensAbove) tier = candidate;
  }
  const rates = tier ?? model.cost;
  const multiplier = serviceTier === undefined ? 1 : (model.serviceTiers?.[serviceTier] ?? 1);
  const dollars =
    (tokens.input * rates.input +
      tokens.output * rates.output +
      tokens.cacheRead * rates.cacheRead +
      tokens.cacheWrite * rates.cacheWrite) /
    1_000_000;
  return { ...tokens, cost: dollars * multiplier };
}
