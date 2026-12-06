import type { AssistantMessage, AssistantMessageDiagnostic } from "../messages.ts";
import type { Model } from "../model.ts";

export type FailureClass =
  | "rate_limit"
  | "auth"
  | "quota"
  | "context_window"
  | "overloaded"
  | "network"
  | "aborted"
  | "provider"
  | "runner";

/** Why a request failed, in the classes a client draws. */
export interface Failure {
  class: FailureClass;
  message: string;
  retryAfterMs?: number;
  resetsAt?: number;
}

const CONTEXT_WINDOW_PATTERNS = [
  /prompt (?:is )?too long/i,
  /prompt exceeds max length/i,
  /request_too_large/i,
  /input is too long for requested model/i,
  /exceeds the context window/i,
  /exceeds (?:the )?(?:model'?s )?maximum context length(?: of [\d,]+ tokens?|\s*\([\d,]+\))/i,
  /input token count.*exceeds the maximum/i,
  /maximum prompt length is \d+/i,
  /reduce the length of the messages/i,
  /maximum context length is \d+ tokens/i,
  /exceeds (?:the )?maximum allowed input length of [\d,]+ tokens?/i,
  /input \(\d+ tokens\) is longer than the model'?s context length \(\d+ tokens\)/i,
  /exceeds the limit of \d+/i,
  /exceeds the available context size/i,
  /greater than the context length/i,
  /context window exceeds limit/i,
  /exceeded model token limit/i,
  /too large for model with \d+ maximum context length/i,
  /prompt has [\d,]+ tokens?, but the configured context size is [\d,]+ tokens?/i,
  /model_context_window_exceeded/i,
  /prompt too long; exceeded (?:max )?context length/i,
  /range of input length should be/i,
  /context[_ ]length[_ ]exceeded/i,
  /too many tokens/i,
  /token limit exceeded/i,
];

const NOT_CONTEXT_WINDOW_PATTERN =
  /^(Throttling error|Service unavailable):|rate limit|too many requests/i;

function pattern(parts: readonly string[]): RegExp {
  return new RegExp(parts.join("|"), "i");
}

const QUOTA_PATTERN = pattern([
  "GoUsageLimitError",
  "FreeUsageLimitError",
  "Monthly usage limit reached",
  "available balance",
  "insufficient[_ -]?quota",
  "out[_ ]of[_ ]credits",
  "out of budget",
  "quota exceeded",
  "billing",
]);

export function reportsQuotaExhaustion(text: string): boolean {
  return QUOTA_PATTERN.test(text);
}

const AUTH_PATTERN = pattern([
  String.raw`\b401\b`,
  "unauthori[sz]ed",
  "invalid (?:x-)?api[ _-]?key",
  "authentication",
]);

const RATE_LIMIT_PATTERN = pattern([
  "rate[_ .-]?limit",
  "too many requests",
  "throttl",
  "ResourceExhausted",
  "retry delay",
]);

const OVERLOADED_PATTERN = pattern([
  String.raw`\b529\b`,
  String.raw`\b5(?:00|02|03|04|20|24)\b`,
  "overload",
  "server_busy",
  "servers are currently busy",
  "currently experiencing high demand",
  "model is at capacity",
  "service.?unavailable",
  "temporarily unavailable",
  "server.?error",
  "internal.?error",
  "provider.?returned.?(?:an.?)?error",
  "exceeded request buffer limit while retrying upstream",
  "you can retry your request",
  "try your request again",
  "please retry your request",
]);

const NETWORK_PATTERN = pattern([
  "network",
  "fetch failed",
  "ECONN",
  "connection.?(?:lost|refused|reset|error)",
  "other side closed",
  "getaddrinfo",
  "ENOTFOUND",
  "EAI_AGAIN",
  "upstream.?connect",
  "unable to forward upstream",
  "upstream.?request.?failed",
  "upstream_stream_read_error",
  "stream was interrupted",
  "http/?2 stream failed",
  String.raw`request to \S+ failed, reason:`,
  "reset before headers",
  "socket hang up",
  "socket connection was closed",
  "timed? out",
  "timeout",
  "terminated",
  "websocket.?(?:closed|error)",
  "ended without",
  "stream ended before message_stop",
  "stream ended before a terminal response event",
  "http2 request did not get a response",
  "stream disconnected before completion",
  "pending stream has been canceled",
]);

const RETRY_DELAY_PATTERN =
  /server requested ([0-9]+(?:\.[0-9]+)?)s retry delay(?: \(max: ([0-9]+(?:\.[0-9]+)?)s\))?/i;

function classForStatus(status: number): FailureClass | undefined {
  if (status === 429) return "rate_limit";

  if (status === 401 || status === 403) return "auth";

  if (status === 402) return "quota";

  if (status === 413) return "context_window";

  if (status >= 500 && status <= 599) return "overloaded";

  return undefined;
}

function structuredClass(message: AssistantMessage): FailureClass | undefined {
  for (const diagnostic of message.diagnostics ?? []) {
    for (const value of [
      diagnostic.details?.status,
      diagnostic.details?.statusCode,
      diagnostic.error?.code,
    ]) {
      const status =
        typeof value === "number"
          ? value
          : typeof value === "string" && /^\d{3}$/u.test(value)
            ? Number(value)
            : Number.NaN;

      if (!Number.isInteger(status)) continue;
      const failureClass = classForStatus(status);

      if (failureClass !== undefined) return failureClass;
    }
  }

  return undefined;
}

function classifyText(text: string): FailureClass {
  if (!NOT_CONTEXT_WINDOW_PATTERN.test(text) && CONTEXT_WINDOW_PATTERNS.some((p) => p.test(text))) {
    return "context_window";
  }

  if (reportsQuotaExhaustion(text)) return "quota";

  if (RATE_LIMIT_PATTERN.test(text)) return "rate_limit";

  if (OVERLOADED_PATTERN.test(text)) return "overloaded";

  if (NETWORK_PATTERN.test(text)) return "network";

  if (AUTH_PATTERN.test(text)) return "auth";

  if (/\b429\b/u.test(text)) return "rate_limit";

  return "provider";
}

function retryAfterMs(message: AssistantMessage): number | undefined {
  for (const diagnostic of message.diagnostics ?? []) {
    for (const key of ["retryAfterMs", "retryDelayMs"]) {
      const value = diagnostic.details?.[key];

      if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
    }
  }

  const match = message.errorMessage?.match(RETRY_DELAY_PATTERN);
  const seconds = match === null || match === undefined ? Number.NaN : Number(match[1]);
  const maximum = match === null || match === undefined ? Number.NaN : Number(match[2]);

  if (!Number.isFinite(seconds) || seconds < 0) return undefined;

  return Number.isFinite(maximum) && maximum > 0 && seconds > maximum ? undefined : seconds * 1000;
}

function silentOverflow(message: AssistantMessage, contextWindow: number | undefined): boolean {
  if (contextWindow === undefined || contextWindow === 0) return false;
  const inputTokens = message.usage.input + message.usage.cacheRead;

  if (message.stopReason === "stop") return inputTokens > contextWindow;

  return (
    message.stopReason === "length" &&
    message.usage.output === 0 &&
    inputTokens >= contextWindow * 0.99
  );
}

/**
 * Classify an assistant message's failure. `model` enables detecting the
 * overflow a provider accepts without an error. A message that did not fail
 * and did not overflow answers `provider` with an empty message.
 */
export function classifyAssistantFailure(
  message: AssistantMessage,
  model?: Pick<Model, "contextWindow">,
): Failure {
  if (message.stopReason === "aborted") {
    return { class: "aborted", message: message.errorMessage ?? "Aborted" };
  }

  if (message.stopReason !== "error") {
    return {
      class: silentOverflow(message, model?.contextWindow) ? "context_window" : "provider",
      message: message.errorMessage ?? "",
    };
  }

  const text = message.errorMessage ?? "Unknown error";
  const failure: Failure = {
    class: reportsQuotaExhaustion(text)
      ? "quota"
      : (structuredClass(message) ?? classifyText(text)),
    message: text,
  };
  const delay = retryAfterMs(message);

  return delay === undefined ? failure : { ...failure, retryAfterMs: delay };
}

export function retryCanHelp(failureClass: FailureClass): boolean {
  switch (failureClass) {
    case "rate_limit":
    case "overloaded":
    case "network":
      return true;
    case "auth":
    case "quota":
    case "context_window":
    case "aborted":
    case "provider":
    case "runner":
      return false;
    default: {
      const _exhaustive: never = failureClass;

      return _exhaustive;
    }
  }
}

const UNSENT = "provider_unsent";

const UNSENT_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "ENETDOWN",
  "EADDRNOTAVAIL",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/**
 * The diagnostic for an error whose cause chain proves the request never reached the provider:
 * its name did not resolve or no connection opened. A reset or a timeout proves nothing, because
 * the provider may already be answering, and charging for, the request.
 */
export function unsentDiagnostic(error: unknown): AssistantMessageDiagnostic | undefined {
  const code = unsentCode(error);

  return code === undefined
    ? undefined
    : { type: UNSENT, timestamp: Date.now(), details: { code } };
}

export function requestUnsent(message: AssistantMessage): boolean {
  return message.diagnostics?.some((diagnostic) => diagnostic.type === UNSENT) ?? false;
}

function unsentCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;

  if ("code" in error && typeof error.code === "string" && UNSENT_CODES.has(error.code)) {
    return error.code;
  }

  return unsentCode(error.cause);
}
