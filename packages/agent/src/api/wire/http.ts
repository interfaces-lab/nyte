import type { Model } from "@nyte-ai/ai/model";
import type { StoreFailure } from "@nyte-ai/sdk/server";
import { errorMessage, num, parseJson, record, str, withTimeout } from "../../read.ts";
import type { Json } from "../../read.ts";
import { quotaResetsAt } from "../resets.ts";
import { calculateUsageCost, extractText, NO_USAGE } from "../types.ts";
import type {
  AssistantMessage,
  Failure,
  ImagePart,
  ModelRequest,
  StopReason,
  TextPart,
  Usage,
} from "../types.ts";

export interface MutableTokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface StreamOutcome {
  readonly content: AssistantMessage["content"];
  readonly tokens: Omit<Usage, "cost">;
  readonly stop: StopReason;
  readonly serviceTier?: string;
  readonly failure?: Failure;
  readonly truncated?: boolean;
}

type PostSseResult =
  | { readonly kind: "stream"; readonly events: AsyncIterable<unknown> }
  | { readonly kind: "failure"; readonly failure: Failure };

const IDLE_TIMEOUT_MS = 5 * 60_000;
const MAX_ERROR_BODY_LENGTH = 2000;
const CONTEXT_OVERFLOW_PATTERN =
  /prompt is too long|context[_ ]length|context[_ ]window|maximum context|too many tokens|input is too long|request too large|exceeds? the (?:maximum|model's|max)|reduce the length/iu;
const QUOTA_ERROR_PATTERN =
  /quota|billing|credit balance|available balance|out of budget|insufficient[_ ]funds|payment required|usage[_ ]?limit/iu;
const OVERLOADED_ERROR_PATTERN =
  /overloaded|over capacity|server is busy|temporarily unavailable/iu;

const TRUNCATED_FAILURE: Failure = {
  class: "network",
  message: "The provider's response ended before it was finished.",
};

export function classifyFailure(status: number | undefined, message: string): StoreFailure {
  if (CONTEXT_OVERFLOW_PATTERN.test(message)) return "context_window";
  if (status === 401 || status === 403) return QUOTA_ERROR_PATTERN.test(message) ? "quota" : "auth";
  if (status === 402) return "quota";
  if (status === 429) return QUOTA_ERROR_PATTERN.test(message) ? "quota" : "rate_limit";
  if (status === 529 || status === 503 || OVERLOADED_ERROR_PATTERN.test(message)) {
    return "overloaded";
  }
  return "provider";
}

function parseRetryAfterMs(headers: Headers): number | undefined {
  const retryAfterMs = Number(headers.get("retry-after-ms"));
  if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) return retryAfterMs;
  const retryAfter = headers.get("retry-after");
  if (retryAfter === null) return undefined;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds)) return seconds > 0 ? seconds * 1000 : undefined;
  const timestamp = Date.parse(retryAfter);
  return Number.isNaN(timestamp) ? undefined : Math.max(0, timestamp - Date.now());
}

function buildNetworkFailure(error: unknown): Failure {
  const cause =
    error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : "";
  return {
    class: "network",
    message: `The provider couldn't be reached (${errorMessage(error)}${cause}).`,
  };
}

function classifyStreamError(signal: AbortSignal, error: unknown): Failure {
  return signal.aborted
    ? { class: "aborted", message: "The request was stopped." }
    : { class: "network", message: errorMessage(error) };
}

function extractRefusalMessage(body: string): string | undefined {
  if (body.trim() === "") return undefined;
  const parsed = parseJson(body);
  const error = parsed?.["error"];
  return (
    str(record(error)?.["message"]) ??
    str(error) ??
    str(parsed?.["message"]) ??
    str(parsed?.["detail"]) ??
    body.trim().slice(0, MAX_ERROR_BODY_LENGTH)
  );
}

async function postSseStream(
  url: string,
  headers: Readonly<Record<string, string>>,
  body: unknown,
  signal: AbortSignal,
  fetcher: typeof fetch,
): Promise<PostSseResult> {
  let response: Response;
  try {
    response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream", ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    return {
      kind: "failure",
      failure: signal.aborted ? classifyStreamError(signal, error) : buildNetworkFailure(error),
    };
  }
  if (!response.ok || response.body === null) {
    const bodyText = await response.text().catch(() => "");
    if (signal.aborted) {
      return { kind: "failure", failure: classifyStreamError(signal, signal.reason) };
    }
    const message = extractRefusalMessage(bodyText) ?? `The provider answered ${response.status}.`;
    return {
      kind: "failure",
      failure: {
        class: classifyFailure(response.status, message),
        message: `${message} (${response.status})`,
        status: response.status,
        retryAfterMs: parseRetryAfterMs(response.headers),
        resetsAt: quotaResetsAt(response.headers, bodyText),
      },
    };
  }
  return { kind: "stream", events: parseSseEvents(response.body, signal) };
}

async function* parseSseEvents(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncIterable<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let remainder = "";
  let dataLines: string[] = [];

  const flushEvent = (): unknown => {
    const joined = dataLines.join("\n");
    dataLines = [];
    if (joined === "" || joined === "[DONE]") return undefined;
    try {
      return JSON.parse(joined);
    } catch {
      return undefined;
    }
  };

  try {
    for (;;) {
      signal.throwIfAborted();
      const readPromise = reader.read();
      void readPromise.catch(() => undefined);
      const read = await withTimeout(
        readPromise,
        IDLE_TIMEOUT_MS,
        `The provider sent nothing for ${IDLE_TIMEOUT_MS / 60_000} minutes.`,
        signal,
      );
      remainder += decoder.decode(read.value, { stream: !read.done });
      for (
        let end = remainder.search(/\r\n|\n|\r/u);
        end >= 0;
        end = remainder.search(/\r\n|\n|\r/u)
      ) {
        // WARNING: A lone CR at the very end may be the first half of a CRLF still on its way, so it isn't a line end yet.
        if (!read.done && remainder[end] === "\r" && end === remainder.length - 1) break;
        const line = remainder.slice(0, end);
        remainder = remainder.slice(end + (remainder.startsWith("\r\n", end) ? 2 : 1));
        if (line === "") {
          const event = flushEvent();
          if (event !== undefined) yield event;
        } else if (!line.startsWith(":")) {
          const colonIndex = line.indexOf(":");
          const field = colonIndex < 0 ? line : line.slice(0, colonIndex);
          if (field === "data") {
            dataLines.push(
              colonIndex < 0 ? "" : line.slice(colonIndex + (line[colonIndex + 1] === " " ? 2 : 1)),
            );
          }
        }
      }
      if (read.done) break;
    }
    const trailing = flushEvent();
    if (trailing !== undefined) yield trailing;
  } finally {
    if (signal.aborted) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function buildFailedMessage(
  model: Model,
  failure: Failure,
  partial?: Partial<AssistantMessage>,
): AssistantMessage {
  return {
    role: "assistant",
    content: partial?.content ?? [],
    provider: model.provider,
    api: model.api,
    model: model.id,
    usage: partial?.usage ?? NO_USAGE,
    stop: failure.class === "aborted" ? "aborted" : "error",
    failure,
  };
}

function buildAssistantMessage(
  model: Model,
  content: AssistantMessage["content"],
  usage: Usage,
  stop: StopReason,
  failure?: Failure,
): AssistantMessage {
  const message: AssistantMessage = {
    role: "assistant",
    content,
    provider: model.provider,
    api: model.api,
    model: model.id,
    usage,
    stop,
  };
  return failure === undefined ? message : buildFailedMessage(model, failure, message);
}

export async function streamSseRequest(options: {
  readonly model: Model;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly signal: AbortSignal;
  readonly fetcher: typeof fetch;
  readonly onEvent: (event: Json) => void;
  readonly finalize: () => StreamOutcome;
}): Promise<AssistantMessage> {
  const sent = await postSseStream(
    options.url,
    options.headers,
    options.body,
    options.signal,
    options.fetcher,
  );
  if (sent.kind === "failure") return buildFailedMessage(options.model, sent.failure);

  let streamFailure: Failure | undefined;
  try {
    for await (const raw of sent.events) {
      const event = record(raw);
      if (event !== undefined) options.onEvent(event);
    }
  } catch (error) {
    streamFailure = classifyStreamError(options.signal, error);
  }

  const outcome = options.finalize();
  const failure =
    streamFailure ??
    outcome.failure ??
    (outcome.truncated === true ? TRUNCATED_FAILURE : undefined);

  return buildAssistantMessage(
    options.model,
    outcome.content,
    calculateUsageCost(options.model, outcome.tokens, outcome.serviceTier),
    outcome.stop,
    failure,
  );
}

export function splitToolResult(content: readonly (TextPart | ImagePart)[]): {
  readonly text: string;
  readonly images: readonly ImagePart[];
} {
  const text = extractText(content, "\n");
  const images = content.filter((part) => part.type === "image");
  return { text: text === "" ? "(no output)" : text, images };
}

export function mergeOpenAiCachedUsage(
  tokens: MutableTokenCounts,
  usage: Json | undefined,
  fields: { readonly input: string; readonly details: string; readonly output: string },
): void {
  if (usage === undefined) return;
  const cached = num(record(usage[fields.details])?.["cached_tokens"]) ?? 0;
  tokens.input = Math.max(0, (num(usage[fields.input]) ?? 0) - cached);
  tokens.cacheRead = cached;
  tokens.output = num(usage[fields.output]) ?? 0;
}

export function sanitizeCallId(id: string): string {
  return id.replaceAll(/[^a-zA-Z0-9_-]/gu, "_").slice(0, 64);
}

export function matchesModelOrigin(message: AssistantMessage, model: Model): boolean {
  return (
    message.provider === model.provider && message.api === model.api && message.model === model.id
  );
}

export function resolveMaxTokens(model: Model, request: ModelRequest): number {
  return Math.min(request.maxTokens ?? model.maxTokens, model.maxTokens);
}

export function parseToolInput(json: string): {
  readonly input: Record<string, unknown>;
  readonly error?: string;
} {
  if (json.trim() === "") return { input: {} };
  const parsed = parseJson(json);
  return parsed !== undefined
    ? { input: parsed }
    : {
        input: {},
        error:
          "This call was not run: its input wasn't a JSON object. Make the call again with valid JSON.",
      };
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/u, "")}/${path.replace(/^\/+/u, "")}`;
}
