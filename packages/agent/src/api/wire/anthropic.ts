import type { Model } from "@nyte-ai/ai/model";
import { num, record, str } from "../../read.ts";
import type { Json } from "../../read.ts";
import { resolveThinkingEffort } from "../types.ts";
import type {
  Auth,
  DeltaHandler,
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
  parseToolInput,
  resolveMaxTokens,
  sanitizeCallId,
  streamSseRequest,
} from "./http.ts";
import type { MutableTokenCounts } from "./http.ts";

const ANTHROPIC_VERSION = "2023-06-01";
const CLAUDE_CODE_VERSION = "2.1.345";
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

type ContentBlock = Record<string, unknown>;

type ContentBlockAccumulator =
  | { readonly type: "text"; text: string }
  | { readonly type: "thinking"; text: string; signature?: string; readonly redacted?: boolean }
  | {
      readonly type: "tool_call";
      readonly id: string;
      readonly name: string;
      argumentsJson: string;
    };

function serializeContentBlocks(content: readonly (TextPart | ImagePart)[]): ContentBlock[] {
  return content.flatMap((part): ContentBlock[] =>
    part.type === "image"
      ? [{ type: "image", source: { type: "base64", media_type: part.mime, data: part.base64 } }]
      : part.text === ""
        ? []
        : [{ type: "text", text: part.text }],
  );
}

function serializeMessages(
  transcript: readonly Message[],
  model: Model,
  mapToolName: (toolName: string) => string,
): ContentBlock[] {
  const turns: { role: "user" | "assistant"; content: ContentBlock[] }[] = [];
  const appendTurn = (role: "user" | "assistant", content: ContentBlock[]): void => {
    if (content.length === 0) return;
    const previous = turns.at(-1);
    if (previous?.role === role) previous.content.push(...content);
    else turns.push({ role, content });
  };
  for (const message of transcript) {
    if (message.role === "user") {
      const content = serializeContentBlocks(message.content);
      appendTurn("user", content.length === 0 ? [{ type: "text", text: "(no text)" }] : content);
    } else if (message.role === "tool") {
      const content = serializeContentBlocks(
        message.failed
          ? message.content.map((part) =>
              part.type === "image"
                ? { type: "text", text: "(image left out of the error)" }
                : part,
            )
          : message.content,
      );
      appendTurn("user", [
        {
          type: "tool_result",
          tool_use_id: sanitizeCallId(message.call),
          content: content.length === 0 ? [{ type: "text", text: "(no output)" }] : content,
          is_error: message.failed ? true : undefined,
        },
      ]);
    } else {
      const isSameModel = matchesModelOrigin(message, model);
      appendTurn(
        "assistant",
        message.content.flatMap((part): ContentBlock[] => {
          if (part.type === "text") {
            return part.text.trim() === "" ? [] : [{ type: "text", text: part.text }];
          }
          if (part.type === "tool_call") {
            return [
              {
                type: "tool_use",
                id: sanitizeCallId(part.id),
                name: mapToolName(part.name),
                input: part.input,
              },
            ];
          }
          if (!isSameModel || part.signature === undefined || part.signature === "") return [];
          return part.redacted === true
            ? [{ type: "redacted_thinking", data: part.signature }]
            : [{ type: "thinking", thinking: part.text, signature: part.signature }];
        }),
      );
    }
  }
  const lastBlock = turns.at(-1)?.content.at(-1);
  if (lastBlock !== undefined) lastBlock["cache_control"] = EPHEMERAL_CACHE_CONTROL;
  return turns;
}

function buildRequestBody(
  model: Model,
  request: ModelRequest,
  auth: Auth,
  mapToolName: (toolName: string) => string,
): ContentBlock {
  const maxTokens = resolveMaxTokens(model, request);
  const effort = resolveThinkingEffort(model, request.thinking);
  const adaptive = model.compat?.["forceAdaptiveThinking"] === true;
  const budget =
    effort === undefined
      ? undefined
      : Math.min(THINKING_BUDGETS[effort] ?? 10_000, maxTokens - 1024);
  const system = [
    ...(auth.via === "oauth" ? [{ type: "text", text: CLAUDE_CODE_SYSTEM }] : []),
    ...(request.system === "" ? [] : [{ type: "text", text: request.system }]),
  ].map((block, index, all) =>
    index === all.length - 1 ? { ...block, cache_control: EPHEMERAL_CACHE_CONTROL } : block,
  );
  const eagerToolInput = model.compat?.["supportsEagerToolInputStreaming"] !== false;
  const tools = request.tools.map((tool, index, all) => ({
    name: mapToolName(tool.name),
    description: tool.description,
    ...(eagerToolInput ? { eager_input_streaming: true } : {}),
    input_schema: { type: "object", ...tool.input },
    ...(index === all.length - 1 && model.compat?.["supportsCacheControlOnTools"] !== false
      ? { cache_control: EPHEMERAL_CACHE_CONTROL }
      : {}),
  }));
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
          : budget !== undefined && budget >= 1024
            ? { type: "enabled", budget_tokens: budget }
            : undefined,
    output_config: effort !== undefined && adaptive ? { effort } : undefined,
    speed: request.modes?.includes("fast") === true ? "fast" : undefined,
  };
}

function buildRequestHeaders(
  model: Model,
  request: ModelRequest,
  auth: Auth,
): Record<string, string> {
  const betas: string[] = [];
  if (auth.via === "oauth") betas.push("claude-code-20250219", "oauth-2025-04-20");
  if (request.tools.length > 0 && model.compat?.["supportsEagerToolInputStreaming"] === false) {
    betas.push("fine-grained-tool-streaming-2025-05-14");
  }
  if (request.tools.length > 0 && model.compat?.["forceAdaptiveThinking"] !== true) {
    betas.push("interleaved-thinking-2025-05-14");
  }
  if (request.modes?.includes("fast") === true) betas.push("fast-mode-2026-02-01");
  const authHeaders: Record<string, string> =
    auth.via === "oauth"
      ? {
          authorization: `Bearer ${auth.key}`,
          "user-agent": `claude-cli/${CLAUDE_CODE_VERSION}`,
          "x-app": "cli",
        }
      : auth.bearer === true
        ? { authorization: `Bearer ${auth.key}` }
        : { "x-api-key": auth.key };
  return {
    "anthropic-version": ANTHROPIC_VERSION,
    ...(betas.length === 0 ? {} : { "anthropic-beta": betas.join(",") }),
    ...authHeaders,
    ...auth.headers,
  };
}

function mergeAnthropicUsage(tokens: MutableTokenCounts, usage: Json | undefined): void {
  tokens.input = num(usage?.["input_tokens"]) ?? tokens.input;
  tokens.output = num(usage?.["output_tokens"]) ?? tokens.output;
  tokens.cacheRead = num(usage?.["cache_read_input_tokens"]) ?? tokens.cacheRead;
  tokens.cacheWrite = num(usage?.["cache_creation_input_tokens"]) ?? tokens.cacheWrite;
}

function createContentBlockAccumulator(block: Json | undefined): ContentBlockAccumulator {
  const kind = str(block?.["type"]);
  if (kind === "tool_use") {
    return {
      type: "tool_call",
      id: str(block?.["id"]) ?? "",
      name: str(block?.["name"]) ?? "",
      argumentsJson: "",
    };
  }
  if (kind === "thinking") return { type: "thinking", text: str(block?.["thinking"]) ?? "" };
  if (kind === "redacted_thinking") {
    return { type: "thinking", text: "", signature: str(block?.["data"]), redacted: true };
  }
  return { type: "text", text: str(block?.["text"]) ?? "" };
}

function applyContentBlockDelta(
  block: ContentBlockAccumulator | undefined,
  delta: Json | undefined,
  index: number,
  onDelta: DeltaHandler | undefined,
  restoreToolName: (wireName: string) => string,
): void {
  if (block === undefined || delta === undefined) return;
  const textDelta = str(delta["text"]);
  const thinkingDelta = str(delta["thinking"]);
  if (textDelta !== undefined && block.type === "text") {
    block.text += textDelta;
    onDelta?.("text", index, textDelta);
  } else if (thinkingDelta !== undefined && block.type === "thinking") {
    block.text += thinkingDelta;
    onDelta?.("thinking", index, thinkingDelta);
  } else if (delta["type"] === "signature_delta" && block.type === "thinking") {
    block.signature = (block.signature ?? "") + (str(delta["signature"]) ?? "");
  } else if (delta["type"] === "input_json_delta" && block.type === "tool_call") {
    const inputDelta = str(delta["partial_json"]) ?? "";
    block.argumentsJson += inputDelta;
    if (inputDelta !== "") {
      onDelta?.("tool_input", index, inputDelta, {
        id: block.id,
        name: restoreToolName(block.name),
      });
    }
  }
}

export function anthropicWire(fetcher: typeof fetch): Wire {
  return (model, request, auth, signal, onDelta) => {
    const mapToolName = (toolName: string): string =>
      auth.via === "oauth" ? (CLAUDE_CODE_TOOLS.get(toolName.toLowerCase()) ?? toolName) : toolName;
    const restoreToolName = (wireName: string): string =>
      request.tools.find((tool) => tool.name.toLowerCase() === wireName.toLowerCase())?.name ??
      wireName;
    const base = model.baseUrl.replace(/\/+$/u, "");
    const url = joinUrl(base, base.endsWith("/v1") ? "messages" : "v1/messages");
    const blocks = new Map<number, ContentBlockAccumulator>();
    const tokens: MutableTokenCounts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    let stopReason: string | undefined;
    let isFast = false;
    let failure: Failure | undefined;

    return streamSseRequest({
      model,
      url,
      headers: buildRequestHeaders(model, request, auth),
      body: buildRequestBody(model, request, auth, mapToolName),
      signal,
      fetcher,
      onEvent(event) {
        const type = str(event["type"]);
        const index = num(event["index"]) ?? 0;
        if (type === "message_start") {
          const usage = record(record(event["message"])?.["usage"]);
          mergeAnthropicUsage(tokens, usage);
          isFast = usage?.["speed"] === "fast";
        } else if (type === "content_block_start") {
          const block = createContentBlockAccumulator(record(event["content_block"]));
          blocks.set(index, block);
          if (block.type === "tool_call") {
            onDelta?.("tool_input", index, "", { id: block.id, name: restoreToolName(block.name) });
          }
        } else if (type === "content_block_delta") {
          applyContentBlockDelta(
            blocks.get(index),
            record(event["delta"]),
            index,
            onDelta,
            restoreToolName,
          );
        } else if (type === "message_delta") {
          stopReason = str(record(event["delta"])?.["stop_reason"]) ?? stopReason;
          mergeAnthropicUsage(tokens, record(event["usage"]));
        } else if (type === "error") {
          const error = record(event["error"]);
          const message =
            str(error?.["message"]) ?? "The provider ended the response with an error.";
          const overloaded = error?.["type"] === "overloaded_error";
          failure = {
            class: overloaded ? "overloaded" : classifyFailure(undefined, message),
            message,
            status: overloaded ? 529 : undefined,
          };
        }
      },
      finalize() {
        const content = [...blocks.entries()]
          .toSorted(([left], [right]) => left - right)
          .flatMap(([, block]): (TextPart | ThinkingPart | ToolCallPart)[] => {
            if (block.type === "text") {
              return block.text === "" ? [] : [{ type: "text", text: block.text }];
            }
            if (block.type === "thinking") {
              return [
                {
                  type: "thinking",
                  text: block.text,
                  signature: block.signature,
                  redacted: block.redacted,
                },
              ];
            }
            const parsed = parseToolInput(block.argumentsJson);
            return [
              {
                type: "tool_call",
                id: block.id,
                name: restoreToolName(block.name),
                input: parsed.input,
                inputError: parsed.error,
              },
            ];
          });
        const refusalFailure: Failure | undefined =
          stopReason === "refusal"
            ? { class: "provider", message: "The model refused the request." }
            : undefined;
        return {
          content,
          tokens,
          stop:
            stopReason === "tool_use"
              ? "tool_use"
              : stopReason === "max_tokens"
                ? "length"
                : "stop",
          serviceTier: isFast ? "fast" : undefined,
          failure: failure ?? refusalFailure,
          truncated: stopReason === undefined,
        };
      },
    });
  };
}
