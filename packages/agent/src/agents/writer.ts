import { randomUUIDv7 } from "node:crypto";
import { ServerError } from "@nyte-ai/sdk/server";
import type {
  ApiJSONObject,
  ChatsOutcome,
  ChatsPart,
  ChatsWrite,
  StoreUsage,
} from "@nyte-ai/sdk/server";
import type { Turn } from "../turn.ts";
import { TOOLS_SERVER_NAME } from "./tools.ts";
import type { AgentTools } from "./tools.ts";

interface AgentTool {
  readonly id: string;
  readonly name: string;
  readonly input?: ApiJSONObject;
}

export interface AgentToolResult {
  readonly text: string;
  readonly outcome?: ChatsOutcome;
  readonly edits?: ChatsWrite[];
}

export interface AgentWriterOptions {
  readonly tools?: Pick<AgentTools, "names" | "takeEdits">;
  readonly textOnly?: boolean;
}

export interface AgentWriter {
  text(delta: string): void;
  thinking(delta: string): void;
  tool(call: AgentTool): void;
  toolOutput(id: string, delta: string): void;
  toolResult(id: string, result: AgentToolResult): void;
  compact(summary: string): void;
  usage(usage: StoreUsage): void;
  takeText(): string;
  finish(): Promise<void>;
}

interface BufferedPart {
  readonly type: "text" | "thinking";
  readonly item: string;
  text: string;
}

interface InFlightTool {
  name: string;
  input: ApiJSONObject | undefined;
  served: boolean;
  lastEmittedSignature: string;
}

const NYTE_TOOL = new RegExp(`^(?:mcp_+)?${TOOLS_SERVER_NAME}[_.:/-]+(.+)$`, "u");
const MISSING_TOOL_RESULT_MESSAGE = "The agent ended the turn without a result for this tool.";
/**
 * Reads the bare name of a Nyte tool from the name an agent gave its call, such as
 * `mcp__nyte__delegate`, `nyte.delegate` or `nyte/delegate`. With offered, only those names count.
 */
export function nyteToolName(name: string, offered?: ReadonlySet<string>): string | undefined {
  const tool = NYTE_TOOL.exec(name)?.[1];

  return tool !== undefined && offered?.has(tool) !== false ? tool : undefined;
}

export function agentWriter(turn: Turn, options: AgentWriterOptions = {}): AgentWriter {
  const { tools, textOnly = false } = options;
  const inFlightTools = new Map<string, InFlightTool>();
  let bufferedParts: BufferedPart[] = [];
  let pendingUsage: StoreUsage | undefined;
  let pendingCompaction: string | undefined;
  let writeQueue = Promise.resolve();
  let firstWriteError: unknown;

  const enqueueWrite = (task: () => Promise<unknown>): void => {
    writeQueue = writeQueue.then(async () => {
      if (firstWriteError !== undefined) return;

      try {
        await task();
      } catch (error) {
        firstWriteError = error;
      }
    });
  };

  const appendBufferedDelta = (type: BufferedPart["type"], delta: string): void => {
    if (delta === "") return;
    let last = bufferedParts.at(-1);

    if (last?.type !== type) {
      last = { type, item: `${type}_${randomUUIDv7()}`, text: "" };
      bufferedParts.push(last);
    }

    last.text += delta;
    turn.progress(last.item, type, delta);
  };

  const drainBufferedParts = (): ChatsPart[] => {
    const parts = bufferedParts
      .filter((part) => part.text.trim() !== "")
      .map((part): ChatsPart => ({ type: part.type, text: part.text }));

    bufferedParts = [];

    return parts;
  };

  const drainPendingUsage = (): StoreUsage | undefined => {
    const usage = pendingUsage;

    pendingUsage = undefined;

    return usage;
  };

  const flushPendingCompaction = (): void => {
    if (pendingCompaction === undefined || inFlightTools.size > 0) return;
    const summary = pendingCompaction;

    pendingCompaction = undefined;
    const parts = drainBufferedParts();
    const usage = parts.length > 0 ? drainPendingUsage() : undefined;

    enqueueWrite(async () => {
      if (parts.length > 0) await turn.append(parts, usage);
      await turn.compact(summary);
    });
  };

  const commitToolResult = (id: string, result: AgentToolResult): void => {
    if (textOnly) return;
    const existingTool = inFlightTools.get(id);

    inFlightTools.delete(id);
    const nyteEdits = existingTool?.served === true ? (tools?.takeEdits() ?? []) : [];
    const edits = [...(result.edits ?? []), ...nyteEdits];
    const call: ChatsPart = {
      type: "tool_call",
      id,
      name: existingTool?.name ?? "tool",
      input: existingTool?.input ?? {},
    };
    const parts = [...drainBufferedParts(), call];
    const usage = drainPendingUsage();

    enqueueWrite(async () => {
      await turn.append(parts, usage);
      await turn.result({
        call: id,
        text: result.text,
        outcome: result.outcome,
        edits: edits.length === 0 ? undefined : edits,
      });
    });
    flushPendingCompaction();
  };

  return {
    text: (delta) => appendBufferedDelta("text", delta),
    thinking: (delta) => appendBufferedDelta("thinking", delta),

    tool(call) {
      if (textOnly) return;
      const existingTool = inFlightTools.get(call.id);
      const served = nyteToolName(call.name, tools?.names);
      const nextTool: InFlightTool = {
        name: served ?? (call.name === "" ? (existingTool?.name ?? "tool") : call.name),
        input: call.input ?? existingTool?.input,
        served: served !== undefined || existingTool?.served === true,
        lastEmittedSignature: existingTool?.lastEmittedSignature ?? "",
      };
      const nextSignature = JSON.stringify([nextTool.name, nextTool.input]);

      inFlightTools.set(call.id, nextTool);
      if (nextSignature === nextTool.lastEmittedSignature) return;
      nextTool.lastEmittedSignature = nextSignature;
      turn.progress(call.id, "tool", "", { name: nextTool.name, input: nextTool.input });
    },

    toolOutput(id, delta) {
      if (!textOnly && delta !== "" && inFlightTools.has(id)) turn.progress(id, "tool", delta);
    },

    toolResult: commitToolResult,

    compact(summary) {
      if (textOnly) return;
      const trimmed = summary.trim();

      if (trimmed === "") return;
      pendingCompaction = trimmed;
      flushPendingCompaction();
    },

    usage(usage) {
      pendingUsage = addUsage(pendingUsage, usage);
    },

    takeText() {
      const text = bufferedParts
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("");

      bufferedParts = [];

      return text;
    },

    async finish() {
      if (textOnly) {
        bufferedParts = [];
        await writeQueue;

        return;
      }

      for (const id of inFlightTools.keys()) {
        commitToolResult(id, { text: MISSING_TOOL_RESULT_MESSAGE, outcome: "unknown" });
      }
      flushPendingCompaction();

      const parts = drainBufferedParts();
      const usage = drainPendingUsage();

      if (parts.length > 0) enqueueWrite(() => turn.append(parts, usage));
      await writeQueue;

      if (
        firstWriteError !== undefined &&
        !(firstWriteError instanceof ServerError && firstWriteError.code === "ended")
      ) {
        throw firstWriteError instanceof Error
          ? firstWriteError
          : new Error("A write to the run was refused.");
      }
    },
  };
}

export function addUsage(base: StoreUsage | undefined, next: StoreUsage): StoreUsage {
  const sum = (left: number | undefined, right: number | undefined): number | undefined =>
    left === undefined && right === undefined ? undefined : (left ?? 0) + (right ?? 0);

  return {
    input: sum(base?.input, next.input),
    output: sum(base?.output, next.output),
    cache_read: sum(base?.cache_read, next.cache_read),
    cache_write: sum(base?.cache_write, next.cache_write),
    cost: sum(base?.cost, next.cost),
  };
}
