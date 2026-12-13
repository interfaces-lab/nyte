import { record, text } from "../read.ts";
import { priced, thinkingSent } from "../types.ts";
import type {
  AssistantMessage,
  Auth,
  Failure,
  ImagePart,
  Message,
  Model,
  Request,
  StopReason,
  StreamEvent,
  TextPart,
  ThinkingPart,
  ToolCallPart,
  Wire,
} from "../types.ts";
import { classify } from "../failure.ts";
import { failed, wasRefused, join, post, toolInput } from "./http.ts";

const VERSION = "2023-06-01";

const CLAUDE_CODE_VERSION = "2.1.345";

const CLAUDE_CODE_SYSTEM = "You are Claude Code, Anthropic's official CLI for Claude.";

const CLAUDE_CODE_TOOLS = [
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
];

const BUDGETS: Readonly<Record<string, number>> = {
  minimal: 1024,
  low: 4096,
  medium: 10_000,
  high: 24_000,
  xhigh: 48_000,
  max: 64_000,
};

const CACHED = { type: "ephemeral" } as const;

type Block = Record<string, unknown>;

function contentBlocks(content: readonly (TextPart | ImagePart)[]): Block[] {
  return content.flatMap((part): Block[] => {
    if (part.type === "image") {
      return [
        { type: "image", source: { type: "base64", media_type: part.mime, data: part.base64 } },
      ];
    }

    return part.text === "" ? [] : [{ type: "text", text: part.text }];
  });
}

function callId(id: string): string {
  return id.replaceAll(/[^a-zA-Z0-9_-]/gu, "_").slice(0, 64);
}

function messages(
  transcript: readonly Message[],
  model: Model,
  name: (tool: string) => string,
): Block[] {
  const turns: { role: "user" | "assistant"; content: Block[] }[] = [];

  const add = (role: "user" | "assistant", content: Block[]): void => {
    const last = turns.at(-1);

    if (content.length === 0) return;
    if (last?.role === role) last.content.push(...content);
    else turns.push({ role, content });
  };

  for (const message of transcript) {
    if (message.role === "user") {
      const content = contentBlocks(message.content);

      add("user", content.length === 0 ? [{ type: "text", text: "(no text)" }] : content);
    } else if (message.role === "tool") {
      const content = contentBlocks(message.content);

      add("user", [
        {
          type: "tool_result",
          tool_use_id: callId(message.call),
          content: content.length === 0 ? [{ type: "text", text: "(no output)" }] : content,
          is_error: message.failed ? true : undefined,
        },
      ]);
    } else {
      const own =
        message.provider === model.provider &&
        message.api === model.api &&
        message.model === model.id;

      add(
        "assistant",
        message.content.flatMap((part): Block[] => {
          if (part.type === "text") {
            return part.text.trim() === "" ? [] : [{ type: "text", text: part.text }];
          }

          if (part.type === "tool_call") {
            return [
              { type: "tool_use", id: callId(part.id), name: name(part.name), input: part.input },
            ];
          }

          if (!own || part.signature === undefined || part.signature === "") return [];

          return part.redacted === true
            ? [{ type: "redacted_thinking", data: part.signature }]
            : [{ type: "thinking", thinking: part.text, signature: part.signature }];
        }),
      );
    }
  }

  const last = turns.at(-1)?.content.at(-1);

  if (last !== undefined) last["cache_control"] = CACHED;

  return turns;
}

function body(model: Model, request: Request, auth: Auth, name: (tool: string) => string): Block {
  const subscription = auth.via === "oauth";
  const maxTokens = Math.min(request.maxTokens ?? model.maxTokens, model.maxTokens);
  const effort = thinkingSent(model, request.thinking);
  const adaptive = model.compat?.["forceAdaptiveThinking"] === true;
  const budget =
    effort === undefined ? undefined : Math.min(BUDGETS[effort] ?? 10_000, maxTokens - 1024);
  const system = [
    ...(subscription ? [{ type: "text", text: CLAUDE_CODE_SYSTEM }] : []),
    ...(request.system === "" ? [] : [{ type: "text", text: request.system }]),
  ].map((block, index, all) =>
    index === all.length - 1 ? { ...block, cache_control: CACHED } : block,
  );
  const tools = request.tools.map((tool, index, all) => ({
    name: name(tool.name),
    description: tool.description,
    input_schema: { type: "object", ...tool.input },
    ...(index === all.length - 1 && model.compat?.["supportsCacheControlOnTools"] !== false
      ? { cache_control: CACHED }
      : {}),
  }));

  return {
    model: model.id,
    max_tokens: maxTokens,
    stream: true,
    system: system.length === 0 ? undefined : system,
    messages: messages(request.messages, model, name),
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

function headers(
  model: Model,
  request: Request,
  auth: Auth,
  bearer: boolean,
): Record<string, string> {
  const betas: string[] = [];

  if (auth.via === "oauth") betas.push("claude-code-20250219", "oauth-2025-04-20");
  if (request.tools.length > 0 && model.compat?.["forceAdaptiveThinking"] !== true) {
    betas.push("interleaved-thinking-2025-05-14");
  }

  if (request.modes?.includes("fast") === true) betas.push("fast-mode-2026-02-01");

  return {
    "anthropic-version": VERSION,
    ...(betas.length === 0 ? {} : { "anthropic-beta": betas.join(",") }),
    ...(auth.via === "oauth"
      ? {
          authorization: `Bearer ${auth.key ?? ""}`,
          "user-agent": `claude-cli/${CLAUDE_CODE_VERSION}`,
          "x-app": "cli",
        }
      : auth.key === undefined
        ? {}
        : bearer
          ? { authorization: `Bearer ${auth.key}` }
          : { "x-api-key": auth.key }),
    ...auth.headers,
  };
}

function stopReason(reason: string | undefined): StopReason {
  if (reason === "tool_use") return "tool_use";
  if (reason === "max_tokens") return "length";

  return "stop";
}

interface Building {
  type: "text" | "thinking" | "tool_call";
  text: string;
  signature?: string;
  redacted?: boolean;
  id?: string;
  name?: string;
  json: string;
}

/** Anthropic's Messages API, and every provider that speaks it. */
export function anthropicWire(
  fetcher: typeof fetch,
  options: { readonly bearer?: (model: Model) => boolean } = {},
): Wire {
  return {
    api: "anthropic-messages",

    async *stream(model, request, auth, signal): AsyncGenerator<StreamEvent> {
      const subscription = auth.via === "oauth";
      const canonical = new Map(CLAUDE_CODE_TOOLS.map((tool) => [tool.toLowerCase(), tool]));
      const sentAs = (tool: string): string =>
        subscription ? (canonical.get(tool.toLowerCase()) ?? tool) : tool;
      const ours = (sent: string): string =>
        request.tools.find((tool) => tool.name.toLowerCase() === sent.toLowerCase())?.name ?? sent;
      const base = model.baseUrl.replace(/\/+$/u, "");
      const url = join(base, base.endsWith("/v1") ? "messages" : "v1/messages");
      const blocks: Building[] = [];
      const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      let stop: string | undefined;
      let fast = false;
      let failure: Failure | undefined;

      const finish = (): AssistantMessage => {
        const content = blocks.flatMap((block): (TextPart | ThinkingPart | ToolCallPart)[] => {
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

          const read = toolInput(block.json);

          return [
            {
              type: "tool_call",
              id: block.id ?? "",
              name: ours(block.name ?? ""),
              input: read.input,
              inputError: read.error,
            },
          ];
        });
        const message: AssistantMessage = {
          role: "assistant",
          content,
          provider: model.provider,
          api: model.api,
          model: model.id,
          usage: priced(model, tokens, fast ? "fast" : undefined),
          stop: stopReason(stop),
        };

        return failure === undefined ? message : failed(model, failure, message);
      };

      try {
        const sent = await post(
          url,
          headers(model, request, auth, options.bearer?.(model) === true),
          body(model, request, auth, sentAs),
          signal,
          fetcher,
        );

        if (wasRefused(sent)) {
          yield { type: "done", message: failed(model, sent) };

          return;
        }

        for await (const { data } of sent.events) {
          const event = record(data);
          const type = text(event?.["type"]);
          const index = typeof event?.["index"] === "number" ? event["index"] : 0;

          if (type === "message_start") {
            const usage = record(record(event?.["message"])?.["usage"]);

            readUsage(tokens, usage);
            fast = usage?.["speed"] === "fast";
          } else if (type === "content_block_start") {
            const block = record(event?.["content_block"]);
            const kind = text(block?.["type"]);

            blocks[index] =
              kind === "tool_use"
                ? {
                    type: "tool_call",
                    text: "",
                    id: text(block?.["id"]),
                    name: text(block?.["name"]),
                    json: "",
                  }
                : kind === "thinking"
                  ? { type: "thinking", text: text(block?.["thinking"]) ?? "", json: "" }
                  : kind === "redacted_thinking"
                    ? {
                        type: "thinking",
                        text: "",
                        signature: text(block?.["data"]),
                        redacted: true,
                        json: "",
                      }
                    : { type: "text", text: text(block?.["text"]) ?? "", json: "" };
          } else if (type === "content_block_delta") {
            const delta = record(event?.["delta"]);
            const block = blocks[index];

            if (block === undefined) continue;
            const said = text(delta?.["text"]);
            const thought = text(delta?.["thinking"]);

            if (said !== undefined && block.type === "text") {
              block.text += said;
              yield { type: "text", index, text: said };
            } else if (thought !== undefined && block.type === "thinking") {
              block.text += thought;
              yield { type: "thinking", index, text: thought };
            } else if (delta?.["type"] === "signature_delta") {
              block.signature = (block.signature ?? "") + (text(delta["signature"]) ?? "");
            } else if (delta?.["type"] === "input_json_delta") {
              block.json += text(delta["partial_json"]) ?? "";
            }
          } else if (type === "message_delta") {
            stop = text(record(event?.["delta"])?.["stop_reason"]) ?? stop;
            readUsage(tokens, record(event?.["usage"]));
          } else if (type === "error") {
            const error = record(event?.["error"]);
            const said =
              text(error?.["message"]) ?? "The provider ended the response with an error.";
            const overloaded = error?.["type"] === "overloaded_error";

            failure = {
              class: overloaded ? "overloaded" : classify(undefined, said),
              message: said,
              status: overloaded ? 529 : undefined,
            };
          }
        }

        if (failure === undefined && stop === undefined) {
          failure = {
            class: "network",
            message: "The provider's response ended before it was finished.",
          };
        }

        if (failure === undefined && stop === "refusal") {
          failure = { class: "provider", message: "The model refused the request." };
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

function readUsage(
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number },
  usage: Readonly<Record<string, unknown>> | undefined,
): void {
  const take = (key: string): number | undefined =>
    typeof usage?.[key] === "number" ? usage[key] : undefined;

  tokens.input = take("input_tokens") ?? tokens.input;
  tokens.output = take("output_tokens") ?? tokens.output;
  tokens.cacheRead = take("cache_read_input_tokens") ?? tokens.cacheRead;
  tokens.cacheWrite = take("cache_creation_input_tokens") ?? tokens.cacheWrite;
}
