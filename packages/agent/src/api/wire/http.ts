import type { Model } from "@nyte-ai/ai/model";
import { errorMessage, parseJson, record, str, withTimeout } from "../../read.ts";
import type { Json } from "../../read.ts";
import { quotaResetsAt } from "../resets.ts";
import { NO_USAGE } from "../types.ts";
import type { AssistantMessage, Failure, Wire } from "../types.ts";
import { anthropic } from "./anthropic.ts";
import { completions } from "./completions.ts";
import { classifyFailure, Reply } from "./reply.ts";
import { responses } from "./responses.ts";

const formats = {
  "anthropic-messages": anthropic,
  "openai-completions": completions,
  "openai-responses": responses,
};

const ABORTED: Failure = { class: "aborted", message: "The request was stopped." };

/** Sends one streaming POST and preserves partial replies on connection errors. */
export function modelWire(fetcher: typeof fetch): Wire {
  return async (model, request, auth, signal, onDelta) => {
    const reply = new Reply(onDelta);
    const { path, headers, body, onEvent } = formats[model.api](model, request, auth, reply);
    const base = model.baseUrl.replace(/\/+$/u, "");
    let response: Response;
    try {
      response = await fetcher(`${base}/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          ...headers,
          ...auth.headers,
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      return failedMessage(model, signal.aborted ? ABORTED : networkFailure(error));
    }

    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => "");
      return failedMessage(model, signal.aborted ? ABORTED : refusal(response, text));
    }

    try {
      await readEvents(response.body, signal, onEvent);
    } catch (error) {
      reply.failure = signal.aborted ? ABORTED : { class: "network", message: errorMessage(error) };
    }
    return reply.finish(model);
  };
}

const IDLE_TIMEOUT_MS = 5 * 60_000;

async function readEvents(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  receive: (event: Json) => void,
) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let remainder = "";
  const data: string[] = [];
  function flush() {
    const joined = data.join("\n");
    data.length = 0;
    if (!joined || joined === "[DONE]") return;
    const event = parseJson(joined);
    if (event) receive(event);
  }

  try {
    for (;;) {
      signal.throwIfAborted();
      const read = await withTimeout(
        reader.read(),
        IDLE_TIMEOUT_MS,
        `The provider sent nothing for ${IDLE_TIMEOUT_MS / 60_000} minutes.`,
        signal,
      );
      remainder += decoder.decode(read.value, { stream: !read.done });
      let start = 0;
      for (const { index, 0: separator } of remainder.matchAll(/\r\n?|\n/gu)) {
        // WARNING: A final CR may be the start of a CRLF split over two reads.
        if (!read.done && separator === "\r" && index + 1 === remainder.length) break;
        const line = remainder.slice(start, index);
        start = index + separator.length;
        if (!line) flush();
        else if (line === "data") data.push("");
        else if (line.startsWith("data:")) data.push(line.slice(line[5] === " " ? 6 : 5));
      }
      if (read.done) return flush();
      remainder = remainder.slice(start);
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Returns a provider failure that arrived before any content. */
export function failedMessage(
  { id: model, provider, api }: Model,
  failure: Failure,
): AssistantMessage {
  return {
    role: "assistant",
    provider,
    api,
    model,
    content: [],
    usage: NO_USAGE,
    stop: "stop",
    failure,
  };
}

function networkFailure(error: unknown): Failure {
  const cause =
    error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : "";
  return {
    class: "network",
    message: `The provider couldn't be reached (${errorMessage(error)}${cause}).`,
  };
}

function refusal({ status, headers }: Response, body: string): Failure {
  const parsed = parseJson(body);
  const error = parsed?.["error"];
  const message =
    str(record(error)?.["message"]) ??
    str(error) ??
    str(parsed?.["message"]) ??
    str(parsed?.["detail"]) ??
    (body.trim().slice(0, 2000) || `The provider answered ${status}.`);
  return {
    class: classifyFailure(status, message),
    message: `${message} (${status})`,
    status,
    retryAfterMs: parseRetryAfterMs(headers),
    resetsAt: quotaResetsAt(headers, body),
  };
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
