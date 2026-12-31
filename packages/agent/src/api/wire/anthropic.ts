import type { Model } from "@nyte-ai/ai/model";
import { num, record, str } from "../../read.ts";
import type { Json } from "../../read.ts";
import { resolveThinkingEffort } from "../types.ts";
import type { Auth, Message, ModelRequest } from "../types.ts";
import { matchesModelOrigin, resolveMaxTokens, sanitizeCallId } from "./request.ts";
import type { RequestFormat } from "./request.ts";
import type { Reply } from "./reply.ts";

/** Streams Messages and restores the tool names Nyte offered to Claude. */
export const anthropic: RequestFormat = (model, request, auth, reply) => ({
  path: /\/v1\/*$/u.test(model.baseUrl) ? "messages" : "v1/messages",
  headers: buildRequestHeaders(model, request, auth),
  body: buildRequestBody(model, request, auth),
  onEvent: (event) => receive(reply, request, event),
});

function receive(reply: Reply, request: ModelRequest, event: Json) {
  const index = num(event["index"]) ?? 0;
  switch (event["type"]) {
    case "message_start": {
      const usage = record(record(event["message"])?.["usage"]);
      mergeUsage(reply, usage);
      reply.serviceTier = usage?.["speed"] === "fast" ? "fast" : undefined;
      break;
    }
    case "content_block_start": {
      const block = record(event["content_block"]) ?? {};
      const type = block["type"];
      if (type === "tool_use") {
        const wireName = str(block["name"]) ?? "";
        const key = wireName.toLowerCase();
        const name =
          request.tools.find((tool) => tool.name.toLowerCase() === key)?.name ?? wireName;
        const id = str(block["id"]) ?? "";
        reply.startCall(index, { type: "tool_call", id, name, json: "" });
      } else if (type === "redacted_thinking") {
        reply.parts.set(index, {
          type: "thinking",
          text: "",
          signature: str(block["data"]),
          redacted: true,
        });
      } else {
        const kind = type === "thinking" ? "thinking" : "text";
        reply.parts.set(index, { type: kind, text: str(block[kind]) ?? "" });
      }
      break;
    }
    case "content_block_delta": {
      const delta = record(event["delta"]);
      const part = reply.parts.get(index);
      if (!part || !delta) return;
      if (part.type === "tool_call" && delta["type"] === "input_json_delta") {
        const json = str(delta["partial_json"]);
        if (json) reply.input(part, json);
      } else if (part.type === "text" || part.type === "thinking") {
        const text = str(delta[part.type]);
        if (text !== undefined) reply.append(index, part.type, text);
        else if (part.type === "thinking" && delta["type"] === "signature_delta") {
          part.signature = (part.signature ?? "") + (str(delta["signature"]) ?? "");
        }
      }
      break;
    }
    case "message_delta": {
      const stop = str(record(event["delta"])?.["stop_reason"]);
      if (stop !== undefined) reply.stop = stop === "max_tokens" ? "length" : "stop";
      if (stop === "refusal") {
        reply.failure ??= { class: "provider", message: "The model refused the request." };
      }
      mergeUsage(reply, record(event["usage"]));
      break;
    }
    case "error": {
      const error = record(event["error"]) ?? {};
      if (error["type"] === "overloaded_error") {
        reply.failure = {
          class: "overloaded",
          status: 529,
          message: str(error["message"]) ?? "The provider ended the response with an error.",
        };
      } else reply.fail(error);
    }
  }
}

function mergeUsage({ tokens }: Reply, usage: Json | undefined): void {
  tokens.input = num(usage?.["input_tokens"]) ?? tokens.input;
  tokens.output = num(usage?.["output_tokens"]) ?? tokens.output;
  tokens.cacheRead = num(usage?.["cache_read_input_tokens"]) ?? tokens.cacheRead;
  tokens.cacheWrite = num(usage?.["cache_creation_input_tokens"]) ?? tokens.cacheWrite;
}

const ANTHROPIC_VERSION = "2023-06-01";
const CLAUDE_CODE_VERSION = "2.1.358";
const CLAUDE_CODE_SYSTEM = "You are Claude Code, Anthropic's official CLI for Claude.";
const CLAUDE_CODE_TOOLS = new Map(
  [
    "Read",
    "Write",
    "Edit",
    "Bash",
    "Grep",
    "Glob",
    "AskUserQuestion",
    "EnterPlanMode",
    "ExitPlanMode",
    "KillShell",
    "NotebookEdit",
    "Skill",
    "Task",
    "TaskOutput",
    "TodoWrite",
    "WebFetch",
    "WebSearch",
  ].map((tool) => [tool.toLowerCase(), tool]),
);
const THINKING_BUDGETS: Readonly<Record<string, number>> = {
  minimal: 1024,
  low: 4096,
  medium: 10_000,
  high: 24_000,
  xhigh: 48_000,
  max: 64_000,
};
const EPHEMERAL_CACHE_CONTROL = { type: "ephemeral" } as const;

function buildRequestHeaders(model: Model, request: ModelRequest, auth: Auth) {
  const headers: Record<string, string> = { "anthropic-version": ANTHROPIC_VERSION };
  const betas: string[] = [];
  if (auth.via === "oauth") {
    betas.push("claude-code-20250219", "oauth-2025-04-20");
    headers["user-agent"] = `claude-cli/${CLAUDE_CODE_VERSION}`;
    headers["x-app"] = "cli";
  }
  if (auth.via === "api_key" && !auth.bearer) headers["x-api-key"] = auth.key;
  else headers.authorization = `Bearer ${auth.key}`;
  if (request.tools.length && model.compat?.["supportsEagerToolInputStreaming"] === false) {
    betas.push("fine-grained-tool-streaming-2025-05-14");
  }
  if (request.tools.length && model.compat?.["forceAdaptiveThinking"] !== true) {
    betas.push("interleaved-thinking-2025-05-14");
  }
  if (request.modes?.includes("fast")) betas.push("fast-mode-2026-02-01");
  if (betas.length) headers["anthropic-beta"] = betas.join(",");
  return headers;
}

function buildRequestBody(model: Model, request: ModelRequest, auth: Auth): Json {
  const mapToolName = (name: string): string =>
    auth.via === "oauth" ? (CLAUDE_CODE_TOOLS.get(name.toLowerCase()) ?? name) : name;
  const maxTokens = resolveMaxTokens(model, request);
  const effort = resolveThinkingEffort(model, request.thinking);
  const adaptive = model.compat?.["forceAdaptiveThinking"] === true;
  const system: Json[] = [];
  if (auth.via === "oauth") system.push({ type: "text", text: CLAUDE_CODE_SYSTEM });
  if (request.system) system.push({ type: "text", text: request.system });
  cacheLast(system);
  const eager = model.compat?.["supportsEagerToolInputStreaming"] !== false;
  const tools = request.tools.map(({ name, description, input }) => ({
    name: mapToolName(name),
    description,
    eager_input_streaming: eager || undefined,
    input_schema: { type: "object", ...input },
  }));
  if (model.compat?.["supportsCacheControlOnTools"] !== false) cacheLast(tools);
  const budget = Math.min(THINKING_BUDGETS[effort ?? ""] ?? 10_000, maxTokens - 1024);
  return {
    model: model.id,
    max_tokens: maxTokens,
    stream: true,
    system: system.length === 0 ? undefined : system,
    messages: serializeMessages(request.messages, model, mapToolName),
    tools: tools.length === 0 ? undefined : tools,
    thinking:
      effort === undefined
        ? undefined
        : adaptive
          ? { type: "adaptive" }
          : budget >= 1024
            ? { type: "enabled", budget_tokens: budget }
            : undefined,
    output_config: effort !== undefined && adaptive ? { effort } : undefined,
    speed: request.modes?.includes("fast") === true ? "fast" : undefined,
  };
}

function serializeMessages(
  transcript: readonly Message[],
  model: Model,
  mapToolName: (toolName: string) => string,
): Json[] {
  const turns: { role: "user" | "assistant"; content: Json[] }[] = [];
  for (const message of transcript) {
    const role = message.role === "tool" ? "user" : message.role;
    const failed = message.role === "tool" && message.failed;
    const same = message.role === "assistant" && matchesModelOrigin(message, model);
    let content: Json[] = [];
    for (const part of message.content) {
      switch (part.type) {
        case "text":
          if (role === "assistant" ? part.text.trim() : part.text) {
            content.push({ type: "text", text: part.text });
          }
          break;
        case "image": {
          const source = { type: "base64", media_type: part.mime, data: part.base64 };
          content.push(
            failed
              ? { type: "text", text: "(image left out of the error)" }
              : { type: "image", source },
          );
          break;
        }
        case "tool_call": {
          const id = sanitizeCallId(part.id);
          const name = mapToolName(part.name);
          content.push({ type: "tool_use", id, name, input: part.input });
          break;
        }
        case "thinking": {
          const { signature } = part;
          if (!same || !signature) break;
          content.push(
            part.redacted
              ? { type: "redacted_thinking", data: signature }
              : { type: "thinking", thinking: part.text, signature },
          );
          break;
        }
      }
    }
    if (!content.length) {
      if (role === "assistant") continue;
      const text = message.role === "tool" ? "(no output)" : "(no text)";
      content.push({ type: "text", text });
    }
    if (message.role === "tool") {
      const tool_use_id = sanitizeCallId(message.call);
      content = [{ type: "tool_result", tool_use_id, content, is_error: failed || undefined }];
    }
    const previous = turns.at(-1);
    if (previous?.role === role) previous.content.push(...content);
    else turns.push({ role, content });
  }
  cacheLast(turns.at(-1)?.content);
  return turns;
}

function cacheLast(blocks?: readonly Json[]) {
  const last = blocks?.at(-1);
  if (last) last.cache_control = EPHEMERAL_CACHE_CONTROL;
}
