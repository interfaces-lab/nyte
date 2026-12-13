import { classify } from "../failure.ts";
import { list, number, record, text } from "../read.ts";
import { priced, thinkingSent } from "../types.ts";
import type {
  AssistantMessage,
  Auth,
  Failure,
  ImagePart,
  Message,
  Model,
  Request,
  StreamEvent,
  TextPart,
  ThinkingPart,
  ToolCallPart,
  Wire,
} from "../types.ts";
import { ORIGINATOR } from "../oauth/chatgpt.ts";
import { failed, wasRefused, join, post, toolInput } from "./http.ts";

const DAYBREAK = "daybreak_blue";

type Item = Record<string, unknown>;

function inputContent(content: readonly (TextPart | ImagePart)[]): Item[] {
  return content.flatMap((part): Item[] => {
    if (part.type === "image") {
      return [
        {
          type: "input_image",
          detail: "auto",
          image_url: `data:${part.mime};base64,${part.base64}`,
        },
      ];
    }

    return part.text === "" ? [] : [{ type: "input_text", text: part.text }];
  });
}

function callId(id: string): string {
  return id.replaceAll(/[^a-zA-Z0-9_-]/gu, "_").slice(0, 64);
}

function kept(signature: string | undefined): Item | undefined {
  if (signature === undefined) return undefined;

  try {
    return record(JSON.parse(signature));
  } catch {
    return undefined;
  }
}

function input(transcript: readonly Message[], model: Model): Item[] {
  return transcript.flatMap((message): Item[] => {
    if (message.role === "user") {
      const content = inputContent(message.content);

      return [
        {
          role: "user",
          content: content.length === 0 ? [{ type: "input_text", text: "(no text)" }] : content,
        },
      ];
    }

    if (message.role === "tool") {
      const said = message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n");
      const images = message.content.filter((part) => part.type === "image");

      return [
        {
          type: "function_call_output",
          call_id: callId(message.call),
          output: said === "" ? "(no output)" : said,
        },
        ...(images.length === 0
          ? []
          : [
              {
                role: "user",
                content: [
                  { type: "input_text", text: `The images ${message.name} returned:` },
                  ...inputContent(images),
                ],
              },
            ]),
      ];
    }

    const own =
      message.provider === model.provider &&
      message.api === model.api &&
      message.model === model.id;

    return message.content.flatMap((part): Item[] => {
      const item = own ? kept(part.signature) : undefined;
      const id = text(item?.["id"]);

      if (part.type === "thinking") {
        const sealed = text(item?.["encrypted_content"]);

        return id === undefined || sealed === undefined
          ? []
          : [
              {
                type: "reasoning",
                id,
                encrypted_content: sealed,
                summary: part.text === "" ? [] : [{ type: "summary_text", text: part.text }],
              },
            ];
      }

      if (part.type === "tool_call") {
        return [
          {
            type: "function_call",
            ...(id === undefined ? {} : { id }),
            call_id: callId(part.id),
            name: part.name,
            arguments: JSON.stringify(part.input),
          },
        ];
      }

      return part.text.trim() === ""
        ? []
        : [
            {
              type: "message",
              role: "assistant",
              ...(id === undefined ? {} : { id, status: "completed" }),
              content: [{ type: "output_text", text: part.text, annotations: [] }],
            },
          ];
    });
  });
}

function body(model: Model, request: Request, auth: Auth): Item {
  const chatgpt = auth.via === "oauth";
  const effort = thinkingSent(model, request.thinking);
  const tools = request.tools.map((tool) => ({
    type: "function",
    name: tool.name,
    description: tool.description,
    parameters: { type: "object", ...tool.input },
    strict: false,
  }));

  return {
    ...model.params,
    model: model.id,
    stream: true,
    store: false,
    instructions:
      request.system === "" && chatgpt
        ? "You are a helpful assistant."
        : request.system || undefined,
    input: input(request.messages, model),
    tools: tools.length === 0 ? undefined : tools,
    tool_choice: tools.length === 0 ? undefined : "auto",
    parallel_tool_calls: tools.length === 0 ? undefined : true,
    reasoning: effort === undefined ? undefined : { effort, summary: "auto" },
    include: model.reasoning ? ["reasoning.encrypted_content"] : undefined,
    max_output_tokens:
      chatgpt || model.compat?.["supportsMaxOutputTokens"] === false
        ? undefined
        : Math.min(request.maxTokens ?? model.maxTokens, model.maxTokens),
    prompt_cache_key:
      request.session === undefined || model.compat?.["promptCacheKeyMode"] === "disabled"
        ? undefined
        : request.session.slice(0, 64),
    service_tier: request.modes?.includes("fast") === true ? "priority" : undefined,
    access_programs: request.modes?.includes("daybreak") === true ? { cyber: DAYBREAK } : undefined,
  };
}

function headers(request: Request, auth: Auth): Record<string, string> {
  return {
    ...(auth.key === undefined ? {} : { authorization: `Bearer ${auth.key}` }),
    ...(auth.via === "oauth"
      ? {
          "chatgpt-account-id": auth.account ?? "",
          originator: ORIGINATOR,
          "openai-beta": "responses=experimental",
          ...(request.session === undefined ? {} : { session_id: request.session }),
        }
      : {}),
    ...auth.headers,
  };
}

/** OpenAI's Responses API, the ChatGPT backend that speaks it, and every provider that does. */
export function responsesWire(fetcher: typeof fetch): Wire {
  return {
    api: "openai-responses",

    async *stream(model, request, auth, signal): AsyncGenerator<StreamEvent> {
      const parts = new Map<number, TextPart | ThinkingPart | ToolCallPart>();
      const json = new Map<number, string>();
      const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      let failure: Failure | undefined;
      let ended: "completed" | "incomplete" | undefined;
      let tier: string | undefined;

      const finish = (): AssistantMessage => {
        const content = [...parts.entries()]
          .toSorted(([left], [right]) => left - right)
          .map(([, part]) => part)
          .filter((part) => part.type !== "text" || part.text !== "");
        const message: AssistantMessage = {
          role: "assistant",
          content,
          provider: model.provider,
          api: model.api,
          model: model.id,
          usage: priced(model, tokens, tier === "priority" || tier === "flex" ? tier : undefined),
          stop: content.some((part) => part.type === "tool_call")
            ? "tool_use"
            : ended === "incomplete"
              ? "length"
              : "stop",
        };

        return failure === undefined ? message : failed(model, failure, message);
      };

      try {
        const sent = await post(
          join(model.baseUrl, "responses"),
          headers(request, auth),
          body(model, request, auth),
          signal,
          fetcher,
        );

        if (wasRefused(sent)) {
          yield { type: "done", message: failed(model, sent) };

          return;
        }

        for await (const { data } of sent.events) {
          const event = record(data);
          const type = text(event?.["type"]) ?? "";
          const index = number(event?.["output_index"]) ?? 0;
          const delta = text(event?.["delta"]) ?? "";
          const held = parts.get(index);

          if (type === "response.output_item.added") {
            const item = record(event?.["item"]);
            const kind = item?.["type"];

            if (kind === "reasoning") parts.set(index, { type: "thinking", text: "" });
            else if (kind === "message") parts.set(index, { type: "text", text: "" });
            else if (kind === "function_call") {
              parts.set(index, {
                type: "tool_call",
                id: text(item?.["call_id"]) ?? "",
                name: text(item?.["name"]) ?? "",
                input: {},
              });
              json.set(index, text(item?.["arguments"]) ?? "");
            }
          } else if (type === "response.output_text.delta" || type === "response.refusal.delta") {
            if (held?.type !== "text") continue;
            parts.set(index, { ...held, text: held.text + delta });
            yield { type: "text", index, text: delta };
          } else if (
            type === "response.reasoning_summary_text.delta" ||
            type === "response.reasoning_text.delta"
          ) {
            if (held?.type !== "thinking") continue;
            parts.set(index, { ...held, text: held.text + delta });
            yield { type: "thinking", index, text: delta };
          } else if (type === "response.reasoning_summary_part.added") {
            if (held?.type !== "thinking" || held.text === "") continue;
            parts.set(index, { ...held, text: `${held.text}\n\n` });
            yield { type: "thinking", index, text: "\n\n" };
          } else if (type === "response.function_call_arguments.delta") {
            json.set(index, (json.get(index) ?? "") + delta);
          } else if (type === "response.output_item.done") {
            const item = record(event?.["item"]);
            const kind = item?.["type"];
            const id = text(item?.["id"]);

            if (kind === "reasoning") {
              const summary = list(item?.["summary"])
                .flatMap((part) => text(record(part)?.["text"]) ?? [])
                .join("\n\n");

              parts.set(index, {
                type: "thinking",
                text: held?.type === "thinking" && held.text !== "" ? held.text : summary,
                signature: JSON.stringify({
                  id,
                  encrypted_content: text(item?.["encrypted_content"]),
                }),
              });
            } else if (kind === "function_call") {
              const read = toolInput(text(item?.["arguments"]) ?? json.get(index) ?? "");

              parts.set(index, {
                type: "tool_call",
                id: text(item?.["call_id"]) ?? (held?.type === "tool_call" ? held.id : ""),
                name: text(item?.["name"]) ?? (held?.type === "tool_call" ? held.name : ""),
                input: read.input,
                inputError: read.error,
                signature: id === undefined ? undefined : JSON.stringify({ id }),
              });
            } else if (kind === "message") {
              const said = list(item?.["content"])
                .flatMap(
                  (part) => text(record(part)?.["text"]) ?? text(record(part)?.["refusal"]) ?? [],
                )
                .join("");

              parts.set(index, {
                type: "text",
                text: held?.type === "text" && held.text !== "" ? held.text : said,
                signature: id === undefined ? undefined : JSON.stringify({ id }),
              });
            }
          } else if (type === "response.completed" || type === "response.incomplete") {
            const response = record(event?.["response"]);
            const usage = record(response?.["usage"]);
            const cached = number(record(usage?.["input_tokens_details"])?.["cached_tokens"]) ?? 0;

            tokens.input = Math.max(0, (number(usage?.["input_tokens"]) ?? 0) - cached);
            tokens.cacheRead = cached;
            tokens.output = number(usage?.["output_tokens"]) ?? 0;
            tier = text(response?.["service_tier"]);
            ended = type === "response.completed" ? "completed" : "incomplete";
          } else if (type === "response.failed" || type === "error") {
            const error =
              record(record(event?.["response"])?.["error"]) ?? record(event?.["error"]) ?? event;
            const said =
              text(error?.["message"]) ?? "The provider ended the response with an error.";
            const code = text(error?.["code"]) ?? "";

            failure = {
              class:
                code === "context_length_exceeded"
                  ? "context_window"
                  : classify(undefined, `${code} ${said}`),
              message: said,
              overflow: code === "context_length_exceeded" ? true : undefined,
            };
          }
        }

        if (failure === undefined && ended === undefined) {
          failure = {
            class: "network",
            message: "The provider's response ended before it was finished.",
          };
        }
      } catch (error) {
        failure = signal.aborted
          ? { class: "aborted", message: "The request was stopped." }
          : { class: "network", message: error instanceof Error ? error.message : String(error) };
      }

      yield { type: "done", message: finish() };
    },
  };
}
