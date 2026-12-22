import type { Model } from "@nyte-ai/ai/model";
import { list, num, record, str } from "../../read.ts";
import { extractText, resolveThinkingEffort } from "../types.ts";
import type {
  Auth,
  Failure,
  ImagePart,
  ModelRequest,
  TextPart,
  ThinkingPart,
  ToolCallPart,
  Wire,
} from "../types.ts";
import {
  classifyFailure,
  joinUrl,
  mergeOpenAiCachedUsage,
  parseToolInput,
  resolveMaxTokens,
  splitToolResult,
  streamSseRequest,
} from "./http.ts";
import type { MutableTokenCounts } from "./http.ts";

type WireItem = Record<string, unknown>;

interface ToolCallAccumulator {
  readonly id: string;
  readonly name: string;
  readonly argumentsJson: string;
}

function serializeUserContent(content: readonly (TextPart | ImagePart)[]): string | WireItem[] {
  if (content.every((part) => part.type === "text")) {
    return extractText(content, "\n") || "(no text)";
  }
  return content.map((part): WireItem =>
    part.type === "image"
      ? { type: "image_url", image_url: { url: `data:${part.mime};base64,${part.base64}` } }
      : { type: "text", text: part.text },
  );
}

function serializeMessages(request: ModelRequest, model: Model): WireItem[] {
  const supportsDeveloperRole =
    model.compat?.["supportsDeveloperRole"] ??
    (model.baseUrl.includes("api.openai.com") && model.reasoning);
  const requiresToolResultName = model.compat?.["requiresToolResultName"] === true;
  const serialized: WireItem[] =
    request.system === ""
      ? []
      : [
          {
            role: supportsDeveloperRole === true ? "developer" : "system",
            content: request.system,
          },
        ];
  for (const message of request.messages) {
    if (message.role === "user") {
      serialized.push({ role: "user", content: serializeUserContent(message.content) });
    } else if (message.role === "tool") {
      const { text, images } = splitToolResult(message.content);
      serialized.push({
        role: "tool",
        tool_call_id: message.call,
        ...(requiresToolResultName ? { name: message.name } : {}),
        content: text,
      });
      if (images.length > 0) {
        serialized.push({
          role: "user",
          content: serializeUserContent([
            { type: "text", text: `The images ${message.name} returned:` },
            ...images,
          ]),
        });
      }
    } else {
      const text = extractText(message.content);
      const toolCalls = message.content.flatMap((part) =>
        part.type === "tool_call"
          ? [
              {
                id: part.id,
                type: "function",
                function: { name: part.name, arguments: JSON.stringify(part.input) },
              },
            ]
          : [],
      );
      if (text.trim() === "" && toolCalls.length === 0) continue;
      serialized.push({
        role: "assistant",
        content:
          text === ""
            ? model.compat?.["requiresNonNullAssistantContent"] === true
              ? ""
              : null
            : text,
        ...(toolCalls.length === 0 ? {} : { tool_calls: toolCalls }),
      });
    }
  }
  return serialized;
}

function buildRequestBody(model: Model, request: ModelRequest): WireItem {
  const effort = resolveThinkingEffort(model, request.thinking);
  const maxTokensField =
    model.compat?.["maxTokensField"] ??
    (model.baseUrl.includes("api.openai.com") ? "max_completion_tokens" : "max_tokens");
  const tools = request.tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: { type: "object", ...tool.input },
    },
  }));
  return {
    ...model.samplingParams,
    model: model.id,
    stream: true,
    stream_options:
      model.compat?.["supportsUsageInStreaming"] === false ? undefined : { include_usage: true },
    messages: serializeMessages(request, model),
    tools: tools.length === 0 ? undefined : tools,
    [typeof maxTokensField === "string" ? maxTokensField : "max_tokens"]: resolveMaxTokens(
      model,
      request,
    ),
    reasoning_effort:
      effort === undefined || model.compat?.["supportsReasoningEffort"] === false
        ? undefined
        : effort,
  };
}

function buildRequestHeaders(auth: Auth): Record<string, string> {
  return {
    authorization: `Bearer ${auth.key}`,
    ...auth.headers,
  };
}

export function completionsWire(fetcher: typeof fetch): Wire {
  return (model, request, auth, signal, onDelta) => {
    const toolCalls = new Map<number, ToolCallAccumulator>();
    const tokens: MutableTokenCounts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let text = "";
    let thinking = "";
    let finishReason: string | undefined;
    let failure: Failure | undefined;

    return streamSseRequest({
      model,
      url: joinUrl(model.baseUrl, "chat/completions"),
      headers: buildRequestHeaders(auth),
      body: buildRequestBody(model, request),
      signal,
      fetcher,
      onEvent(chunk) {
        const error = record(chunk["error"]);
        if (error !== undefined) {
          const message = str(error["message"]) ?? "The provider ended the response with an error.";
          failure = { class: classifyFailure(undefined, message), message };
          return;
        }
        mergeOpenAiCachedUsage(tokens, record(chunk["usage"]), {
          input: "prompt_tokens",
          details: "prompt_tokens_details",
          output: "completion_tokens",
        });
        const choice = record(list(chunk["choices"])[0]);
        const delta = record(choice?.["delta"]);
        const contentDelta = str(delta?.["content"]);
        const reasoningDelta = str(delta?.["reasoning_content"]) ?? str(delta?.["reasoning"]);
        finishReason = str(choice?.["finish_reason"]) ?? finishReason;
        if (reasoningDelta) {
          thinking += reasoningDelta;
          onDelta?.("thinking", 0, reasoningDelta);
        }
        if (contentDelta) {
          text += contentDelta;
          onDelta?.("text", 1, contentDelta);
        }
        for (const entry of list(delta?.["tool_calls"])) {
          const call = record(entry);
          const index = num(call?.["index"]) ?? 0;
          const fn = record(call?.["function"]);
          const existing = toolCalls.get(index) ?? { id: "", name: "", argumentsJson: "" };
          const argumentsDelta = str(fn?.["arguments"]) ?? "";
          const next = {
            id: str(call?.["id"]) ?? existing.id,
            name: existing.name + (str(fn?.["name"]) ?? ""),
            argumentsJson: existing.argumentsJson + argumentsDelta,
          };
          if (!toolCalls.has(index)) {
            onDelta?.("tool_input", index, "", { id: next.id, name: next.name });
          }
          toolCalls.set(index, next);
          if (argumentsDelta !== "") {
            onDelta?.("tool_input", index, argumentsDelta, { id: next.id, name: next.name });
          }
        }
      },
      finalize() {
        const content: (TextPart | ThinkingPart | ToolCallPart)[] = [
          ...(thinking === "" ? [] : [{ type: "thinking" as const, text: thinking }]),
          ...(text === "" ? [] : [{ type: "text" as const, text }]),
          ...[...toolCalls.entries()]
            .toSorted(([left], [right]) => left - right)
            .map(([, call]): ToolCallPart => {
              const parsed = parseToolInput(call.argumentsJson);
              return {
                type: "tool_call",
                id: call.id,
                name: call.name,
                input: parsed.input,
                inputError: parsed.error,
              };
            }),
        ];
        return {
          content,
          tokens,
          stop: toolCalls.size > 0 ? "tool_use" : finishReason === "length" ? "length" : "stop",
          failure,
          truncated: finishReason === undefined && model.compat?.["supportsFinishReason"] !== false,
        };
      },
    });
  };
}
