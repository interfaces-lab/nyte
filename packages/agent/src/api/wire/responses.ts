import type { Model } from "@nyte-ai/ai/model";
import { list, num, parseJson, record, str } from "../../read.ts";
import type { Json } from "../../read.ts";
import { OPENAI_ORIGINATOR, resolveThinkingEffort } from "../types.ts";
import type {
  Auth,
  Failure,
  ImagePart,
  Message,
  ModelRequest,
  TextPart,
  ThinkingPart,
  ToolCallPart,
  Wire,
} from "../types.ts";
import {
  classifyFailure,
  joinUrl,
  matchesModelOrigin,
  mergeOpenAiCachedUsage,
  parseToolInput,
  resolveMaxTokens,
  sanitizeCallId,
  splitToolResult,
  streamSseRequest,
} from "./http.ts";
import type { MutableTokenCounts } from "./http.ts";

const DAYBREAK_PROGRAM = "daybreak_blue";

type WireItem = Record<string, unknown>;

interface ResponsesStreamState {
  readonly parts: Map<number, TextPart | ThinkingPart | ToolCallPart>;
  readonly toolArguments: Map<number, string>;
  readonly tokens: MutableTokenCounts;
  failure?: Failure;
  ended?: "completed" | "incomplete";
  serviceTier?: string;
}

function serializeInputContent(content: readonly (TextPart | ImagePart)[]): WireItem[] {
  return content.flatMap((part): WireItem[] =>
    part.type === "image"
      ? [
          {
            type: "input_image",
            detail: "auto",
            image_url: `data:${part.mime};base64,${part.base64}`,
          },
        ]
      : part.text === ""
        ? []
        : [{ type: "input_text", text: part.text }],
  );
}

function serializeInput(transcript: readonly Message[], model: Model): WireItem[] {
  return transcript.flatMap((message): WireItem[] => {
    if (message.role === "user") {
      const content = serializeInputContent(message.content);
      return [
        {
          role: "user",
          content: content.length === 0 ? [{ type: "input_text", text: "(no text)" }] : content,
        },
      ];
    }
    if (message.role === "tool") {
      const { text, images } = splitToolResult(message.content);
      return [
        {
          type: "function_call_output",
          call_id: sanitizeCallId(message.call),
          output: text,
        },
        ...(images.length === 0
          ? []
          : [
              {
                role: "user",
                content: [
                  { type: "input_text", text: `The images ${message.name} returned:` },
                  ...serializeInputContent(images),
                ],
              },
            ]),
      ];
    }
    const isSameModel = matchesModelOrigin(message, model);
    return message.content.flatMap((part): WireItem[] => {
      const metadata =
        isSameModel && part.signature !== undefined ? parseJson(part.signature) : undefined;
      const itemId = str(metadata?.["id"]);
      if (part.type === "thinking") {
        const encryptedContent = str(metadata?.["encrypted_content"]);
        return itemId === undefined || encryptedContent === undefined
          ? []
          : [
              {
                type: "reasoning",
                id: itemId,
                encrypted_content: encryptedContent,
                summary: part.text === "" ? [] : [{ type: "summary_text", text: part.text }],
              },
            ];
      }
      if (part.type === "tool_call") {
        return [
          {
            type: "function_call",
            ...(itemId === undefined ? {} : { id: itemId }),
            call_id: sanitizeCallId(part.id),
            name: part.name,
            arguments: JSON.stringify(part.input),
            // WARNING: OpenAI returned the call as completed, and GPT-6.2+ drops the reasoning after a call that is sent back any other way.
            status: "completed",
          },
        ];
      }
      return part.text.trim() === ""
        ? []
        : [
            {
              type: "message",
              role: "assistant",
              ...(itemId === undefined ? {} : { id: itemId, status: "completed" }),
              content: [{ type: "output_text", text: part.text, annotations: [] }],
            },
          ];
    });
  });
}

function buildRequestBody(model: Model, request: ModelRequest, auth: Auth): WireItem {
  const isChatGptOAuth = auth.via === "oauth";
  const effort = resolveThinkingEffort(model, request.thinking);
  const tools = request.tools.map((tool) => ({
    type: "function",
    name: tool.name,
    description: tool.description,
    parameters: { type: "object", ...tool.input },
    strict: false,
  }));
  const instructionRole =
    model.reasoning && model.compat?.["supportsDeveloperRole"] !== false ? "developer" : "system";
  return {
    ...model.samplingParams,
    model: model.id,
    stream: true,
    store: false,
    // WARNING: The system prompt goes first in `input`, not in `instructions`: GPT-6.2+ appends instructions after the input, which defeats prompt caching across turns.
    input: [
      ...(request.system === "" ? [] : [{ role: instructionRole, content: request.system }]),
      ...serializeInput(request.messages, model),
    ],
    ...(isChatGptOAuth ? { text: { verbosity: "low" } } : {}),
    tools: tools.length === 0 ? undefined : tools,
    tool_choice: tools.length === 0 ? undefined : "auto",
    parallel_tool_calls: tools.length === 0 ? undefined : true,
    reasoning: effort === undefined ? undefined : { effort, summary: "auto" },
    include: model.reasoning ? ["reasoning.encrypted_content"] : undefined,
    max_output_tokens:
      isChatGptOAuth || model.compat?.["supportsMaxOutputTokens"] === false
        ? undefined
        : resolveMaxTokens(model, request),
    prompt_cache_key:
      request.session === undefined || model.compat?.["promptCacheKeyMode"] === "disabled"
        ? undefined
        : request.session.slice(0, 64),
    service_tier: request.modes?.includes("fast") === true ? "priority" : undefined,
    access_programs:
      request.modes?.includes("daybreak") === true ? { cyber: DAYBREAK_PROGRAM } : undefined,
  };
}

function sessionAffinityHeaders(model: Model, session: string | undefined): Record<string, string> {
  if (session === undefined) return {};
  const format =
    model.compat?.["sessionAffinityFormat"] ??
    (model.provider === "openrouter" || model.baseUrl.includes("openrouter.ai")
      ? "openrouter"
      : "openai");
  if (format === "openrouter") return { "x-session-id": session };
  return {
    ...(format === "openai" ? { "session-id": session } : {}),
    "x-client-request-id": session,
  };
}

function buildRequestHeaders(
  model: Model,
  request: ModelRequest,
  auth: Auth,
): Record<string, string> {
  return {
    authorization: `Bearer ${auth.key}`,
    ...sessionAffinityHeaders(model, request.session),
    ...(auth.via === "oauth"
      ? {
          "chatgpt-account-id": auth.account ?? "",
          originator: OPENAI_ORIGINATOR,
          "openai-beta": "responses=experimental",
        }
      : {}),
    ...auth.headers,
  };
}

function handleOutputItemAdded(
  state: ResponsesStreamState,
  index: number,
  item: Json | undefined,
): void {
  const kind = item?.["type"];
  if (kind === "reasoning") {
    state.parts.set(index, { type: "thinking", text: "" });
  } else if (kind === "message") {
    state.parts.set(index, { type: "text", text: "" });
  } else if (kind === "function_call") {
    state.parts.set(index, {
      type: "tool_call",
      id: str(item?.["call_id"]) ?? "",
      name: str(item?.["name"]) ?? "",
      input: {},
    });
    state.toolArguments.set(index, str(item?.["arguments"]) ?? "");
  }
}

function handleOutputItemDone(
  state: ResponsesStreamState,
  index: number,
  item: Json | undefined,
): void {
  const existing = state.parts.get(index);
  const kind = item?.["type"];
  const itemId = str(item?.["id"]);
  if (kind === "reasoning") {
    const summary = list(item?.["summary"])
      .flatMap((part) => str(record(part)?.["text"]) ?? [])
      .join("\n\n");
    state.parts.set(index, {
      type: "thinking",
      text: existing?.type === "thinking" && existing.text !== "" ? existing.text : summary,
      signature: JSON.stringify({
        id: itemId,
        encrypted_content: str(item?.["encrypted_content"]),
      }),
    });
  } else if (kind === "function_call") {
    const parsed = parseToolInput(str(item?.["arguments"]) ?? state.toolArguments.get(index) ?? "");
    state.parts.set(index, {
      type: "tool_call",
      id: str(item?.["call_id"]) ?? (existing?.type === "tool_call" ? existing.id : ""),
      name: str(item?.["name"]) ?? (existing?.type === "tool_call" ? existing.name : ""),
      input: parsed.input,
      inputError: parsed.error,
      signature: itemId === undefined ? undefined : JSON.stringify({ id: itemId }),
    });
  } else if (kind === "message") {
    const fallbackText = list(item?.["content"])
      .flatMap((part) => str(record(part)?.["text"]) ?? str(record(part)?.["refusal"]) ?? [])
      .join("");
    state.parts.set(index, {
      type: "text",
      text: existing?.type === "text" && existing.text !== "" ? existing.text : fallbackText,
      signature: itemId === undefined ? undefined : JSON.stringify({ id: itemId }),
    });
  }
}

function handleTerminalEvent(state: ResponsesStreamState, type: string, event: Json): void {
  if (type === "response.completed" || type === "response.incomplete") {
    const response = record(event["response"]);
    mergeOpenAiCachedUsage(state.tokens, record(response?.["usage"]), {
      input: "input_tokens",
      details: "input_tokens_details",
      output: "output_tokens",
    });
    state.serviceTier = str(response?.["service_tier"]);
    state.ended = type === "response.completed" ? "completed" : "incomplete";
    return;
  }
  const error = record(record(event["response"])?.["error"]) ?? record(event["error"]) ?? event;
  const message = str(error["message"]) ?? "The provider ended the response with an error.";
  const code = str(error["code"]) ?? "";
  state.failure = {
    class:
      code === "context_length_exceeded"
        ? "context_window"
        : classifyFailure(undefined, `${code} ${message}`),
    message,
  };
}

export function responsesWire(fetcher: typeof fetch): Wire {
  return (model, request, auth, signal, onDelta) => {
    const state: ResponsesStreamState = {
      parts: new Map(),
      toolArguments: new Map(),
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };

    return streamSseRequest({
      model,
      url: joinUrl(model.baseUrl, "responses"),
      headers: buildRequestHeaders(model, request, auth),
      body: buildRequestBody(model, request, auth),
      signal,
      fetcher,
      onEvent(event) {
        const type = str(event["type"]) ?? "";
        const index = num(event["output_index"]) ?? 0;
        const delta = str(event["delta"]) ?? "";
        const current = state.parts.get(index);
        if (type === "response.output_item.added") {
          handleOutputItemAdded(state, index, record(event["item"]));
          const added = state.parts.get(index);
          if (added?.type === "tool_call") {
            onDelta?.("tool_input", index, "", { id: added.id, name: added.name });
          }
        } else if (type === "response.output_text.delta" || type === "response.refusal.delta") {
          if (current?.type !== "text") return;
          state.parts.set(index, { ...current, text: current.text + delta });
          onDelta?.("text", index, delta);
        } else if (
          type === "response.reasoning_summary_text.delta" ||
          type === "response.reasoning_text.delta"
        ) {
          if (current?.type !== "thinking") return;
          state.parts.set(index, { ...current, text: current.text + delta });
          onDelta?.("thinking", index, delta);
        } else if (type === "response.reasoning_summary_part.added") {
          if (current?.type !== "thinking" || current.text === "") return;
          state.parts.set(index, { ...current, text: `${current.text}\n\n` });
          onDelta?.("thinking", index, "\n\n");
        } else if (type === "response.function_call_arguments.delta") {
          state.toolArguments.set(index, (state.toolArguments.get(index) ?? "") + delta);
          if (current?.type === "tool_call" && delta !== "") {
            onDelta?.("tool_input", index, delta, { id: current.id, name: current.name });
          }
        } else if (type === "response.output_item.done") {
          handleOutputItemDone(state, index, record(event["item"]));
        } else if (
          type === "response.completed" ||
          type === "response.incomplete" ||
          type === "response.failed" ||
          type === "error"
        ) {
          handleTerminalEvent(state, type, event);
        }
      },
      finalize() {
        const content = [...state.parts.entries()]
          .toSorted(([left], [right]) => left - right)
          .map(([, part]) => part)
          .filter((part) => part.type !== "text" || part.text !== "");
        return {
          content,
          tokens: state.tokens,
          stop: state.ended === "incomplete" ? "length" : "stop",
          serviceTier:
            state.serviceTier === "priority" || state.serviceTier === "flex"
              ? state.serviceTier
              : undefined,
          failure: state.failure,
          truncated: state.ended === undefined,
        };
      },
    });
  };
}
