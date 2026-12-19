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

/** The result of a tool the agent ran itself. */
export interface AgentToolResult {
  readonly text: string;
  readonly outcome?: ChatsOutcome;
  /** The file changes the tool made. Edits a served Nyte tool made are added to them. */
  readonly edits?: ChatsWrite[];
}

/** What the writer needs of a turn: it shows live work and saves entries. */
export type AgentWriterTurn = Pick<Turn, "progress" | "append" | "result" | "compact">;

export interface AgentWriterOptions {
  /**
   * The Nyte tools served to the agent. A call to one of them is saved under its bare name, and
   * its result carries the edits the tool made.
   */
  readonly tools?: Pick<AgentTools, "names" | "takeEdits">;
  /**
   * Saves nothing to the chat, for a run that only writes a summary. Text and thinking are still
   * shown live, and the text is kept for {@link AgentWriter.takeText}. Tool calls are dropped.
   */
  readonly textOnly?: boolean;
}

/**
 * Turns what an external agent streams into a chat's live work and entries. Text and thinking are
 * shown as they arrive, and saved when a tool call ends, a summary is written or
 * {@link AgentWriter.finish} runs.
 * Writes go to the server in order.
 */
export interface AgentWriter {
  text(delta: string): void;
  thinking(delta: string): void;
  tool(call: AgentTool): void;
  toolOutput(id: string, delta: string): void;
  toolResult(id: string, result: AgentToolResult): void;
  /**
   * Saves a summary the agent wrote of the chat, after the text before it. A blank summary is
   * ignored.
   */
  compact(summary: string): void;
  /** Adds to the usage saved with the next entry. */
  usage(usage: StoreUsage): void;
  /** Returns the text not yet saved, and drops all of it, thinking included. */
  takeText(): string;
  /**
   * Ends every tool call still open with a result that says the agent gave none, saves what is
   * left, and waits for every write. It throws the first write the server refused, unless the run
   * had already ended.
   */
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
 * `mcp__nyte__delegate`, `nyte.delegate` or `nyte/delegate`. When `offered` is given, only the
 * names in it count. It returns undefined for any other tool.
 */
export function nyteToolName(name: string, offered?: ReadonlySet<string>): string | undefined {
  const tool = NYTE_TOOL.exec(name)?.[1];

  return tool !== undefined && offered?.has(tool) !== false ? tool : undefined;
}

/** Makes the {@link AgentWriter} of one run of `turn`. */
export function agentWriter(turn: AgentWriterTurn, options: AgentWriterOptions = {}): AgentWriter {
  const { tools, textOnly = false } = options;
  const inFlightTools = new Map<string, InFlightTool>();
  let bufferedParts: BufferedPart[] = [];
  let pendingUsage: StoreUsage | undefined;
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

    // WARNING: Don't hold a summary back until the running calls end: text written after it would land before it, where a model reading from the summary on never sees it.
    compact(summary) {
      if (textOnly) return;
      const trimmed = summary.trim();

      if (trimmed === "") return;
      const parts = drainBufferedParts();
      const usage = parts.length > 0 ? drainPendingUsage() : undefined;

      enqueueWrite(async () => {
        if (parts.length > 0) await turn.append(parts, usage);
        await turn.compact(trimmed);
      });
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
