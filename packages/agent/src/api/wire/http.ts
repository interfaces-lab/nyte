import { classify, networkFailure, retryAfterMs } from "../failure.ts";
import { record, text } from "../read.ts";
import { quotaResetsAt } from "../resets.ts";
import type { AssistantMessage, Failure, Model } from "../types.ts";
import { NO_USAGE } from "../types.ts";

const IDLE_MS = 5 * 60_000;

const BODY_KEPT = 2000;

export interface Sent {
  /** The events of the answer, each with the name it was sent under and its data, parsed. */
  readonly events: AsyncIterable<{ readonly event: string | undefined; readonly data: unknown }>;
  readonly headers: Headers;
}

/**
 * Posts one streaming request. Resolves with its events, or with why it failed: the provider
 * refused it, or it never arrived. Rejects only when `signal` aborted.
 */
export async function post(
  url: string,
  headers: Readonly<Record<string, string>>,
  body: unknown,
  signal: AbortSignal,
  fetcher: typeof fetch,
): Promise<Sent | Failure> {
  let response: Response;

  try {
    response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream", ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    signal.throwIfAborted();

    return networkFailure(error);
  }

  if (!response.ok || response.body === null) {
    const said = await response.text().catch(() => "");

    signal.throwIfAborted();
    const message = refusal(said) ?? `The provider answered ${response.status}.`;

    return {
      class: classify(response.status, message),
      message: `${message} (${response.status})`,
      status: response.status,
      retryAfterMs: retryAfterMs(response.headers),
      resetsAt: quotaResetsAt(response.headers, said),
      overflow: classify(response.status, message) === "context_window" ? true : undefined,
    };
  }

  return { events: events(response.body, signal), headers: response.headers };
}

export function wasRefused(sent: Sent | Failure): sent is Failure {
  return "class" in sent;
}

/** What a refusal's body says, whatever shape the provider wrapped it in. */
export function refusal(body: string): string | undefined {
  if (body.trim() === "") return undefined;

  try {
    const read = record(JSON.parse(body));
    const error = read?.["error"];
    const said =
      text(record(error)?.["message"]) ??
      text(error) ??
      text(read?.["message"]) ??
      text(read?.["detail"]);

    if (said !== undefined) return said;
  } catch {}

  return body.trim().slice(0, BODY_KEPT);
}

async function* events(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<{ readonly event: string | undefined; readonly data: unknown }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let name: string | undefined;
  let data: string[] = [];

  const take = (): { readonly event: string | undefined; readonly data: unknown } | undefined => {
    const joined = data.join("\n");
    const event = name;

    name = undefined;
    data = [];
    if (joined === "" || joined === "[DONE]") return undefined;

    try {
      return { event, data: JSON.parse(joined) };
    } catch {
      return undefined;
    }
  };

  try {
    for (;;) {
      const idle = Promise.withResolvers<never>();
      const timer = setTimeout(
        () => idle.reject(new Error(`The provider sent nothing for ${IDLE_MS / 60_000} minutes.`)),
        IDLE_MS,
      );
      const read = await Promise.race([reader.read(), idle.promise]).finally(() =>
        clearTimeout(timer),
      );

      rest += decoder.decode(read.value, { stream: !read.done });

      for (let end = rest.search(/\r\n|\n|\r/u); end >= 0; end = rest.search(/\r\n|\n|\r/u)) {
        // WARNING: A lone CR at the very end may be the first half of a CRLF still on its way, so it isn't a line end yet.
        if (!read.done && rest[end] === "\r" && end === rest.length - 1) break;
        const line = rest.slice(0, end);

        rest = rest.slice(end + (rest.startsWith("\r\n", end) ? 2 : 1));

        if (line === "") {
          const event = take();

          if (event !== undefined) yield event;
        } else if (!line.startsWith(":")) {
          const colon = line.indexOf(":");
          const field = colon < 0 ? line : line.slice(0, colon);
          const value = colon < 0 ? "" : line.slice(colon + (line[colon + 1] === " " ? 2 : 1));

          if (field === "event") name = value;
          else if (field === "data") data.push(value);
        }
      }

      if (read.done) break;
    }

    const last = take();

    if (last !== undefined) yield last;
  } finally {
    if (signal.aborted) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** The message a response ends as when it failed. */
export function failed(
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

/** A tool call's input as the model wrote it, or why it can't be read as an object in JSON. */
export function toolInput(json: string): {
  readonly input: Record<string, unknown>;
  readonly error?: string;
} {
  if (json.trim() === "") return { input: {} };

  try {
    const read = record(JSON.parse(json));

    if (read !== undefined) return { input: { ...read } };
  } catch {}

  return {
    input: {},
    error:
      "This call was not run: its input wasn't a JSON object. Make the call again with valid JSON.",
  };
}

/** A URL made of a base and a path, with exactly one slash between them. */
export function join(base: string, path: string): string {
  return `${base.replace(/\/+$/u, "")}/${path.replace(/^\/+/u, "")}`;
}
