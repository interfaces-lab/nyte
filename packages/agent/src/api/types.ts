import type { ApiJSONObject, StoreFailure, StoreThinking } from "@nyte-ai/sdk/server";

/** A wire format: how a request and its streamed answer look. The engine speaks these three. */
export type Api = "anthropic-messages" | "openai-responses" | "openai-completions";

export const APIS: readonly Api[] = [
  "anthropic-messages",
  "openai-responses",
  "openai-completions",
];

/** A switch a model offers beside its thinking level. */
export type Mode = "fast" | "daybreak";

/** Dollars per million tokens. */
export interface Rates {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export interface Cost extends Rates {
  /** Rates for a whole request whose input is longer than a threshold; the highest that fits applies. */
  readonly tiers?: readonly (Rates & { readonly inputTokensAbove: number })[];
}

/**
 * What a provider is sent for each thinking level. A string goes as it is, null hides the level,
 * and a level left out goes under its own name, for off through high; xhigh and max are offered
 * only when given a string.
 */
export type ThinkingLevels = Readonly<Partial<Record<StoreThinking, string | null>>>;

/** What differs in how a provider speaks its wire format. A flag left out takes the format's usual. */
export type Compat = Readonly<Record<string, unknown>>;

/** A model the engine can call: where it is, how it is spoken to and what it can do. */
export interface Model {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly api: Api;
  /** Where requests go, without the format's own path, such as `https://api.openai.com/v1`. */
  readonly baseUrl: string;
  readonly reasoning: boolean;
  readonly thinkingLevels?: ThinkingLevels;
  readonly images: boolean;
  readonly cost: Cost;
  readonly contextWindow: number;
  readonly maxTokens: number;
  /** Sent with every request, each value resolved like an `apiKey` in `models.json`. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly compat?: Compat;
  /** Fields put into every request's body, for a provider of an OpenAI format that wants them. */
  readonly params?: Readonly<Record<string, unknown>>;
  readonly modes?: readonly Mode[];
  /** What a request costs more on a service tier, such as `priority`, as a factor. */
  readonly serviceTiers?: Readonly<Record<string, number>>;
  readonly status?: string;
}

export interface TextPart {
  readonly type: "text";
  readonly text: string;
  /** What the provider needs back with the text, when it gave something. */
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
  /** What the provider needs back to go on from the thinking. Only the model that wrote it can use it. */
  readonly signature?: string;
  /** True when the provider kept the thinking to itself and `signature` is all there is. */
  readonly redacted?: boolean;
}

export interface ToolCallPart {
  readonly type: "tool_call";
  readonly id: string;
  readonly name: string;
  readonly input: ApiJSONObject;
  /** Set when the model's input wasn't an object in JSON: the call is refused with this. */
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

/** Tokens a response took, and what they cost in dollars. */
export interface Usage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly cost: number;
}

export const NO_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };

/** Why a response failed, as far as its provider said. */
export interface Failure {
  readonly class: StoreFailure;
  readonly message: string;
  /** The HTTP status, when the provider answered with one. */
  readonly status?: number;
  /** How long the provider asked to wait before another try. */
  readonly retryAfterMs?: number;
  /** When the provider said the account's quota resets, in milliseconds since the epoch. */
  readonly resetsAt?: number;
  /** True when the request didn't fit the model's context window. */
  readonly overflow?: boolean;
}

export interface AssistantMessage {
  readonly role: "assistant";
  readonly content: readonly (TextPart | ThinkingPart | ToolCallPart)[];
  /** The model that wrote it. A signature goes back only to the same provider, format and model. */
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
  /** The JSON Schema of the tool's input. */
  readonly input: ApiJSONObject;
}

/** One request for one response. */
export interface Request {
  readonly system: string;
  readonly messages: readonly Message[];
  readonly tools: readonly Tool[];
  /** The level to think at. Absent or `off` asks for none. */
  readonly thinking?: StoreThinking;
  readonly modes?: readonly Mode[];
  /** What a provider keys its prompt cache by: the chat. */
  readonly session?: string;
  /** A cap on the response, below the model's own. */
  readonly maxTokens?: number;
}

/** How a request is signed: a key or token, and what else the account sends. */
export interface Auth {
  /** The API key, or an OAuth access token. Absent for a provider that takes none. */
  readonly key?: string;
  /** How the key came to be: a subscription's token changes what a request must look like. */
  readonly via: "api_key" | "oauth" | "none";
  /** The ChatGPT account the token belongs to. */
  readonly account?: string;
  /** Headers resolved for this request, the provider's and the model's. */
  readonly headers: Readonly<Record<string, string>>;
}

/** What a response says while it is being written, then the whole of it. */
export type StreamEvent =
  | { readonly type: "text"; readonly index: number; readonly text: string }
  | { readonly type: "thinking"; readonly index: number; readonly text: string }
  | { readonly type: "done"; readonly message: AssistantMessage };

/** Sends requests in one wire format. */
export interface Wire {
  readonly api: Api;
  /**
   * Starts one response. It never throws for a failed request: the stream ends with a `done`
   * whose message stopped with `error`, or `aborted` when `signal` did, and says why.
   */
  stream(
    model: Model,
    request: Request,
    auth: Auth,
    signal: AbortSignal,
  ): AsyncIterable<StreamEvent>;
}

/** The levels a model can think at, in order, as the picker offers them. */
export function thinkingOffered(
  model: Pick<Model, "reasoning" | "thinkingLevels">,
): StoreThinking[] {
  if (!model.reasoning) return [];
  const map = model.thinkingLevels ?? {};
  const usual: readonly StoreThinking[] = ["off", "minimal", "low", "medium", "high"];
  const asked: readonly StoreThinking[] = ["xhigh", "max"];

  return [
    ...usual.filter((level) => map[level] !== null),
    ...asked.filter((level) => typeof map[level] === "string"),
  ];
}

/**
 * What to send for a thinking level: the model's own word for it, or undefined when the model
 * doesn't think at all or the level is off and the model has no word for off. A level the model
 * doesn't offer falls to the nearest one it does.
 */
export function thinkingSent(
  model: Pick<Model, "reasoning" | "thinkingLevels">,
  level: StoreThinking | undefined,
): string | undefined {
  if (!model.reasoning) return undefined;
  const map = model.thinkingLevels ?? {};

  if (level === undefined || level === "off") {
    const off = map.off;

    return typeof off === "string" ? off : undefined;
  }

  const offered = thinkingOffered(model).filter((each) => each !== "off");

  if (offered.length === 0) return undefined;
  const order: readonly StoreThinking[] = ["minimal", "low", "medium", "high", "xhigh", "max"];
  const want = order.indexOf(level);
  const nearest = offered.toSorted(
    (left, right) => Math.abs(order.indexOf(left) - want) - Math.abs(order.indexOf(right) - want),
  )[0];

  return nearest === undefined ? undefined : (map[nearest] ?? nearest);
}

/** What `usage` costs on `model`, with the tier a long request falls in and a service tier's factor. */
export function priced(
  model: Pick<Model, "cost" | "serviceTiers">,
  tokens: Omit<Usage, "cost">,
  serviceTier?: string,
): Usage {
  const sent = tokens.input + tokens.cacheRead + tokens.cacheWrite;
  const tier = (model.cost.tiers ?? [])
    .filter((each) => sent > each.inputTokensAbove)
    .toSorted((left, right) => right.inputTokensAbove - left.inputTokensAbove)[0];
  const rates: Rates = tier ?? model.cost;
  const factor = serviceTier === undefined ? 1 : (model.serviceTiers?.[serviceTier] ?? 1);
  const dollars =
    (tokens.input * rates.input +
      tokens.output * rates.output +
      tokens.cacheRead * rates.cacheRead +
      tokens.cacheWrite * rates.cacheWrite) /
    1_000_000;

  return { ...tokens, cost: dollars * factor };
}
