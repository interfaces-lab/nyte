import { randomUUIDv7 } from "node:crypto";
import type { Model } from "@nyte-ai/ai/model";
import type { StoreFailure } from "@nyte-ai/sdk/server";
import { num, parseJson, record, str } from "../../read.ts";
import type { Json } from "../../read.ts";
import { calculateUsageCost } from "../types.ts";
import type { AssistantMessage, DeltaHandler, Failure, StopReason } from "../types.ts";

interface Call {
  type: "tool_call" | "pending_call";
  id: string;
  name: string;
  json: string;
  signature?: string;
}

type Part =
  | { type: "text"; text: string; item?: string; signature?: string }
  | { type: "thinking"; text: string; item?: string; signature?: string; redacted?: boolean }
  | { type: "arguments"; json: string }
  | Call;

const TRUNCATED_FAILURE: Failure = {
  class: "network",
  message: "The provider's response ended before it was finished.",
};

/** Collects the ordered content, usage and completion status of one streamed reply. */
export class Reply {
  readonly parts = new Map<number, Part>();
  readonly tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  private readonly emit: DeltaHandler | undefined;
  stop?: StopReason;
  failure?: Failure;
  serviceTier?: "priority" | "flex" | "fast";

  constructor(emit?: DeltaHandler) {
    this.emit = emit;
  }

  append(index: number, kind: "text" | "thinking", text: string): void {
    const part = this.parts.get(index);
    if (part?.type !== kind) return;
    part.text += text;
    this.emit?.({ kind, id: (part.item ??= `${kind}_${randomUUIDv7()}`), text });
  }

  startCall(index: number, call: Call) {
    this.parts.set(index, call);
    this.emit?.({ kind: "tool", id: call.id, name: call.name, text: "" });
  }

  input(call: Call, text: string): void {
    call.json += text;
    this.emit?.({ kind: "tool_input", text, id: call.id, name: call.name });
  }

  openAIUsage(usage: Json | undefined, format: "responses" | "completions"): void {
    if (!usage) return;
    const input = format === "responses" ? "input_tokens" : "prompt_tokens";
    const output = format === "responses" ? "output_tokens" : "completion_tokens";
    const cached = num(record(usage[`${input}_details`])?.["cached_tokens"]) ?? 0;
    this.tokens.input = Math.max(0, (num(usage[input]) ?? 0) - cached);
    this.tokens.cacheRead = cached;
    this.tokens.output = num(usage[output]) ?? 0;
  }

  fail(error: Json, code = ""): void {
    const message = str(error["message"]) ?? "The provider ended the response with an error.";
    this.failure = { class: classifyFailure(undefined, `${code} ${message}`), message };
  }

  finish(model: Model): AssistantMessage {
    const content: AssistantMessage["content"][number][] = [];
    for (const [, part] of [...this.parts].sort(([a], [b]) => a - b)) {
      if (part.type === "arguments") continue;
      if (part.type === "text" || part.type === "thinking") {
        const { item: _item, ...saved } = part;
        if (saved.type === "thinking" || saved.text) content.push(saved);
        continue;
      }
      const { id, name, signature, json } = part;
      const input = part.type === "pending_call" || !json.trim() ? {} : parseJson(json);
      content.push({
        type: "tool_call",
        id,
        name,
        signature,
        input: input ?? {},
        inputError:
          input === undefined
            ? "This call was not run: its input wasn't a JSON object. Make the call again with valid JSON."
            : undefined,
      });
    }
    return {
      role: "assistant",
      provider: model.provider,
      api: model.api,
      model: model.id,
      content,
      usage: calculateUsageCost(model, this.tokens, this.serviceTier),
      stop: this.stop ?? "stop",
      failure: this.failure ?? (this.stop === undefined ? TRUNCATED_FAILURE : undefined),
    };
  }
}

const CONTEXT_OVERFLOW_PATTERN =
  /prompt is too long|context[_ ]length|context[_ ]window|maximum context|too many tokens|input is too long|request too large|exceeds? the (?:maximum|model's|max)|reduce the length/iu;
const QUOTA_ERROR_PATTERN =
  /quota|billing|credit balance|available balance|out of budget|insufficient[_ ]funds|payment required|usage[_ ]?limit/iu;
const OVERLOADED_ERROR_PATTERN =
  /overloaded|over capacity|server is busy|temporarily unavailable/iu;

/** Classifies provider failures for the retry loop. */
export function classifyFailure(status: number | undefined, message: string): StoreFailure {
  if (CONTEXT_OVERFLOW_PATTERN.test(message)) return "context_window";
  if (status === 401 || status === 403) return QUOTA_ERROR_PATTERN.test(message) ? "quota" : "auth";
  if (status === 402) return "quota";
  if (status === 429) return QUOTA_ERROR_PATTERN.test(message) ? "quota" : "rate_limit";
  if (status === 529 || status === 503 || OVERLOADED_ERROR_PATTERN.test(message)) {
    return "overloaded";
  }
  return "provider";
}
