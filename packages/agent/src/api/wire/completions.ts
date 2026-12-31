import type { Model } from "@nyte-ai/ai/model";
import { list, nonEmpty, num, record, str } from "../../read.ts";
import type { Json } from "../../read.ts";
import { extractText, resolveThinkingEffort } from "../types.ts";
import type { ImagePart, ModelRequest, TextPart } from "../types.ts";
import { resolveMaxTokens, splitToolResult, functionTool } from "./request.ts";
import type { RequestFormat } from "./request.ts";
import type { Reply } from "./reply.ts";

/** Streams OpenAI Chat Completions, including providers that omit the finish reason. */
export const completions: RequestFormat = (model, request, auth, reply) => {
  if (model.compat?.["supportsFinishReason"] === false) reply.stop = "stop";
  return {
    path: "chat/completions",
    headers: { authorization: `Bearer ${auth.key}` },
    body: buildRequestBody(model, request),
    onEvent: (chunk) => receive(reply, chunk),
  };
};

function receive(reply: Reply, chunk: Json) {
  const error = record(chunk["error"]);
  if (error) return reply.fail(error);
  reply.openAIUsage(record(chunk["usage"]), "completions");
  const choice = record(list(chunk["choices"])[0]);
  const delta = record(choice?.["delta"]);
  const reason = str(choice?.["finish_reason"]);
  if (reason !== undefined) reply.stop = reason === "length" ? "length" : "stop";
  const thinking = str(delta?.["reasoning_content"]) ?? str(delta?.["reasoning"]);
  const text = str(delta?.["content"]);
  if (thinking) {
    if (!reply.parts.has(0)) reply.parts.set(0, { type: "thinking", text: "" });
    reply.append(0, "thinking", thinking);
  }
  if (text) {
    if (!reply.parts.has(1)) reply.parts.set(1, { type: "text", text: "" });
    reply.append(1, "text", text);
  }
  for (const entry of list(delta?.["tool_calls"])) {
    const call = record(entry);
    const index = num(call?.["index"]) ?? 0;
    const position = index + 2;
    const fn = record(call?.["function"]);
    const id = nonEmpty(call?.["id"]);
    const name = str(fn?.["name"]) ?? "";
    let part = reply.parts.get(position);
    if (part?.type === "tool_call") {
      part.id = id ?? part.id;
      part.name += name;
    } else {
      part = { type: "tool_call", id: id ?? "", name, json: "" };
      reply.startCall(position, part);
    }
    const input = str(fn?.["arguments"]);
    if (input) reply.input(part, input);
  }
}

function buildRequestBody(model: Model, request: ModelRequest): Json {
  const effort = resolveThinkingEffort(model, request.thinking);
  const maxTokensField =
    str(model.compat?.["maxTokensField"]) ??
    (model.baseUrl.includes("api.openai.com") ? "max_completion_tokens" : "max_tokens");
  const tools = request.tools.map((tool) => ({ type: "function", function: functionTool(tool) }));
  return {
    ...model.samplingParams,
    model: model.id,
    stream: true,
    stream_options:
      model.compat?.["supportsUsageInStreaming"] === false ? undefined : { include_usage: true },
    messages: serializeMessages(request, model),
    tools: tools.length === 0 ? undefined : tools,
    [maxTokensField]: resolveMaxTokens(model, request),
    reasoning_effort: model.compat?.["supportsReasoningEffort"] === false ? undefined : effort,
  };
}

function serializeMessages(request: ModelRequest, model: Model): Json[] {
  const supportsDeveloperRole =
    model.compat?.["supportsDeveloperRole"] ??
    (model.baseUrl.includes("api.openai.com") && model.reasoning);
  const requiresToolResultName = model.compat?.["requiresToolResultName"] === true;
  const serialized: Json[] = [];
  if (request.system) {
    serialized.push({
      role: supportsDeveloperRole === true ? "developer" : "system",
      content: request.system,
    });
  }
  for (const message of request.messages) {
    if (message.role === "user") {
      serialized.push({ role: "user", content: serializeUserContent(message.content) });
    } else if (message.role === "tool") {
      const { text, images } = splitToolResult(message);
      serialized.push({
        role: "tool",
        tool_call_id: message.call,
        name: requiresToolResultName ? message.name : undefined,
        content: text,
      });
      if (images.length) serialized.push({ role: "user", content: serializeUserContent(images) });
    } else {
      const text = extractText(message.content);
      const toolCalls = message.content
        .filter((part) => part.type === "tool_call")
        .map((part) => ({
          id: part.id,
          type: "function",
          function: { name: part.name, arguments: JSON.stringify(part.input) },
        }));
      if (text.trim() === "" && toolCalls.length === 0) continue;
      serialized.push({
        role: "assistant",
        content: text || (model.compat?.["requiresNonNullAssistantContent"] === true ? "" : null),
        tool_calls: toolCalls.length ? toolCalls : undefined,
      });
    }
  }
  return serialized;
}

function serializeUserContent(content: readonly (TextPart | ImagePart)[]): string | Json[] {
  if (content.every((part) => part.type === "text")) {
    return extractText(content, "\n") || "(no text)";
  }
  return content.map((part): Json =>
    part.type === "image"
      ? { type: "image_url", image_url: { url: `data:${part.mime};base64,${part.base64}` } }
      : { type: "text", text: part.text },
  );
}
