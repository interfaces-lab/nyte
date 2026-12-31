import type { Model } from "@nyte-ai/ai/model";
import { num, parseJson, record, records, str } from "../../read.ts";
import type { Json } from "../../read.ts";
import { OPENAI_ORIGINATOR, resolveThinkingEffort } from "../types.ts";
import type { Auth, ImagePart, Message, ModelRequest, TextPart } from "../types.ts";
import {
  matchesModelOrigin,
  resolveMaxTokens,
  sanitizeCallId,
  splitToolResult,
  functionTool,
} from "./request.ts";
import type { RequestFormat } from "./request.ts";
import type { Reply } from "./reply.ts";

/** Streams Responses, keeping incomplete function arguments out of the transcript. */
export const responses: RequestFormat = (model, request, auth, reply) => ({
  path: "responses",
  headers: buildRequestHeaders(model, request, auth),
  body: buildRequestBody(model, request, auth),
  onEvent: (event) => receive(reply, event),
});

function receive(reply: Reply, event: Json) {
  const type = event["type"];
  const index = num(event["output_index"]) ?? 0;
  const delta = str(event["delta"]) ?? "";
  switch (type) {
    case "response.output_item.added":
    case "response.output_item.done":
      return outputItem(reply, index, record(event["item"]) ?? {}, type);
    case "response.output_text.delta":
    case "response.refusal.delta":
      return reply.append(index, "text", delta);
    case "response.reasoning_summary_text.delta":
    case "response.reasoning_text.delta":
      return reply.append(index, "thinking", delta);
    case "response.reasoning_summary_part.added": {
      const current = reply.parts.get(index);
      if (current?.type === "thinking" && current.text) reply.append(index, "thinking", "\n\n");
      return;
    }
    case "response.function_call_arguments.delta": {
      const part = reply.parts.get(index);
      if (!part) reply.parts.set(index, { type: "arguments", json: delta });
      else if (part.type === "arguments") part.json += delta;
      else if (part.type === "pending_call" && delta) reply.input(part, delta);
      return;
    }
    case "response.completed":
    case "response.incomplete": {
      const response = record(event["response"]);
      reply.openAIUsage(record(response?.["usage"]), "responses");
      const tier = response?.["service_tier"];
      reply.serviceTier = tier === "priority" || tier === "flex" ? tier : undefined;
      reply.stop = type === "response.incomplete" ? "length" : "stop";
      return;
    }
    case "response.failed":
    case "error": {
      const error = record(record(event["response"])?.["error"]) ?? record(event["error"]) ?? event;
      reply.fail(error, str(error["code"]));
    }
  }
}

function outputItem(
  reply: Reply,
  index: number,
  item: Json,
  event: "response.output_item.added" | "response.output_item.done",
) {
  const kind = item["type"];
  const added = event === "response.output_item.added";
  const previous = added ? undefined : reply.parts.get(index);
  const id = str(item["id"]);
  if (kind === "function_call") {
    const call =
      previous?.type === "pending_call" || previous?.type === "tool_call" ? previous : undefined;
    const name = str(item["name"]) ?? call?.name ?? "";
    const callId = str(item["call_id"]) ?? call?.id ?? "";
    const json =
      str(item["arguments"]) ?? (previous?.type === "arguments" ? previous.json : call?.json) ?? "";
    if (added) reply.startCall(index, { type: "pending_call", id: callId, name, json });
    else {
      reply.parts.set(index, {
        type: "tool_call",
        id: callId,
        name,
        json,
        signature: id === undefined ? undefined : JSON.stringify({ id }),
      });
    }
    return;
  }
  if (kind !== "reasoning" && kind !== "message") return;
  const type = kind === "reasoning" ? "thinking" : "text";
  if (added) {
    reply.parts.set(index, { type, text: "" });
    return;
  }
  let text = previous?.type === type ? previous.text : "";
  if (type === "thinking") {
    text ||= records(item["summary"])
      .flatMap((part) => str(part["text"]) ?? [])
      .join("\n\n");
    const signature = JSON.stringify({ id, encrypted_content: str(item["encrypted_content"]) });
    reply.parts.set(index, { type, text, signature });
  } else {
    text ||= records(item["content"])
      .map((part) => str(part["text"]) ?? str(part["refusal"]))
      .join("");
    reply.parts.set(index, {
      type,
      text,
      signature: id === undefined ? undefined : JSON.stringify({ id }),
    });
  }
}

function buildRequestHeaders(model: Model, { session }: ModelRequest, auth: Auth) {
  const headers: Record<string, string> = { authorization: `Bearer ${auth.key}` };
  if (auth.via === "oauth") {
    headers["chatgpt-account-id"] = auth.account ?? "";
    headers.originator = OPENAI_ORIGINATOR;
    headers["openai-beta"] = "responses=experimental";
  }
  if (session === undefined) return headers;
  const format =
    model.compat?.["sessionAffinityFormat"] ??
    (model.provider === "openrouter" || model.baseUrl.includes("openrouter.ai")
      ? "openrouter"
      : "openai");
  if (format === "openai") headers["session-id"] = session;
  headers[format === "openrouter" ? "x-session-id" : "x-client-request-id"] = session;
  return headers;
}

const DAYBREAK_PROGRAM = "daybreak_blue";

function buildRequestBody(model: Model, request: ModelRequest, auth: Auth): Json {
  const isChatGptOAuth = auth.via === "oauth";
  const effort = resolveThinkingEffort(model, request.thinking);
  const tools = request.tools.map((tool) => ({
    type: "function",
    ...functionTool(tool),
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
    tools: tools.length ? tools : undefined,
    tool_choice: tools.length ? "auto" : undefined,
    parallel_tool_calls: tools.length ? true : undefined,
    reasoning: effort === undefined ? undefined : { effort, summary: "auto" },
    include: model.reasoning ? ["reasoning.encrypted_content"] : undefined,
    max_output_tokens:
      isChatGptOAuth || model.compat?.["supportsMaxOutputTokens"] === false
        ? undefined
        : resolveMaxTokens(model, request),
    prompt_cache_key:
      model.compat?.["promptCacheKeyMode"] === "disabled"
        ? undefined
        : request.session?.slice(0, 64),
    service_tier: request.modes?.includes("fast") === true ? "priority" : undefined,
    access_programs:
      request.modes?.includes("daybreak") === true ? { cyber: DAYBREAK_PROGRAM } : undefined,
  };
}

function serializeInput(transcript: readonly Message[], model: Model): Json[] {
  const input: Json[] = [];
  for (const message of transcript) {
    if (message.role === "user") {
      const content = serializeInputContent(message.content);
      if (!content.length) content.push({ type: "input_text", text: "(no text)" });
      input.push({ role: "user", content });
      continue;
    }
    if (message.role === "tool") {
      const { text, images } = splitToolResult(message);
      input.push({
        type: "function_call_output",
        call_id: sanitizeCallId(message.call),
        output: text,
      });
      if (images.length) input.push({ role: "user", content: serializeInputContent(images) });
      continue;
    }
    const same = matchesModelOrigin(message, model);
    for (const part of message.content) {
      const metadata = same && part.signature !== undefined ? parseJson(part.signature) : undefined;
      const id = str(metadata?.["id"]);
      if (part.type === "thinking") {
        const encrypted_content = str(metadata?.["encrypted_content"]);
        if (id === undefined || encrypted_content === undefined) continue;
        const summary = part.text ? [{ type: "summary_text", text: part.text }] : [];
        input.push({ type: "reasoning", id, encrypted_content, summary });
      } else if (part.type === "tool_call") {
        input.push({
          type: "function_call",
          id,
          call_id: sanitizeCallId(part.id),
          name: part.name,
          arguments: JSON.stringify(part.input),
          // WARNING: GPT-6.2+ drops reasoning after a replayed call without its completed status.
          status: "completed",
        });
      } else if (part.text.trim()) {
        input.push({
          type: "message",
          role: "assistant",
          id,
          status: id === undefined ? undefined : "completed",
          content: [{ type: "output_text", text: part.text, annotations: [] }],
        });
      }
    }
  }
  return input;
}

function serializeInputContent(content: readonly (TextPart | ImagePart)[]): Json[] {
  return content.flatMap((part): Json[] => {
    if (part.type === "text") return part.text ? [{ type: "input_text", text: part.text }] : [];
    return [
      { type: "input_image", detail: "auto", image_url: `data:${part.mime};base64,${part.base64}` },
    ];
  });
}
