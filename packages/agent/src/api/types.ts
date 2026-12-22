import type { Mode, Model, TokenRates } from "@nyte-ai/ai/model";
import type { ApiJSONObject, StoreFailure, StoreThinking } from "@nyte-ai/sdk/server";
import { pickThinking, THINKING_LEVELS } from "../thinking.ts";

export const OPENAI_ORIGINATOR = "nyte";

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

/**
 * What a streamed delta adds to: the reply's text, its thinking, or the JSON arguments of a tool
 * call, which arrive as fragments of one JSON object that only parses once the call ends.
 */
export type DeltaKind = "text" | "thinking" | "tool_input";

/** The tool call a `tool_input` delta belongs to. */
export interface DeltaCall {
  readonly id: string;
  /** The tool's name as the request offered it. */
  readonly name: string;
}

/**
 * Takes one streamed delta of the block at `index`. A `tool_input` delta always comes with `call`,
 * and its `text` is the next fragment of the call's arguments JSON, or empty when the call starts.
 */
export type DeltaHandler = (kind: DeltaKind, index: number, text: string, call?: DeltaCall) => void;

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

/**
 * The thinking levels a model offers, from least to most. A reasoning model offers every level its
 * map doesn't set to null, except `xhigh` and `max`, which it offers only when the map names them.
 */
export function supportedThinkingLevels(
  model: Pick<Model, "reasoning" | "thinkingLevelMap">,
): StoreThinking[] {
  if (!model.reasoning) return [];
  const levels = model.thinkingLevelMap ?? {};
  return THINKING_LEVELS.filter((level) =>
    level === "xhigh" || level === "max"
      ? typeof levels[level] === "string"
      : levels[level] !== null,
  );
}

/**
 * What a request sends for a thinking level, from the model's map, or undefined to send nothing.
 * A level the model doesn't offer is moved to one it does, as {@link pickThinking} picks it, and a
 * level the map doesn't name is sent by its own name.
 */
export function resolveThinkingEffort(
  model: Pick<Model, "reasoning" | "thinkingLevelMap">,
  level: StoreThinking | undefined,
): string | undefined {
  if (!model.reasoning) return undefined;
  const levels = model.thinkingLevelMap ?? {};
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
