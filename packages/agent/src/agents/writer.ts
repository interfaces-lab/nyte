import { randomUUIDv7 } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { ServerError } from "@nyte-ai/sdk/server";
import type {
  ApiJSONObject,
  ChatsOutcome,
  ChatsPart,
  ChatsWrite,
  IdChat,
  StoreUsage,
} from "@nyte-ai/sdk/server";
import type { ToolPlace, Turn } from "../turn.ts";
import { TOOLS_SERVER_NAME } from "./tools.ts";
import type { AgentTools } from "./tools.ts";

export interface AgentCall {
  readonly name: string;
  readonly input?: ApiJSONObject;
}

interface AgentTool extends AgentCall {
  readonly id: string;
}

export interface AgentToolResult {
  readonly text: string;
  readonly outcome?: ChatsOutcome;
  readonly edits?: ChatsWrite[];
  /** The chat of the subagent the call started or waited on, once it is there. */
  readonly child?: Promise<IdChat | undefined>;
}

export type AgentWriterTurn = Pick<Turn, "progress" | "append" | "result" | "compact" | "spend">;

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
  locate(name: string, input: ApiJSONObject): Promise<ToolPlace | undefined>;
  compact(summary: string): void;
  usage(usage: StoreUsage): void;
  takeText(): string;
  /** Saves what was said so far, so what comes next is a message of its own. */
  flush(): Promise<void>;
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
const LOCATE_EVERY_MS = 20;
const LOCATE_TRIES = 50;
const MISSING_TOOL_RESULT_MESSAGE = "The agent ended the turn without a result for this tool.";
function nyteToolName(name: string, offered?: ReadonlySet<string>): string | undefined {
  const tool = NYTE_TOOL.exec(name)?.[1];

  return tool !== undefined && offered?.has(tool) !== false ? tool : undefined;
}

export function agentWriter(turn: AgentWriterTurn, options: AgentWriterOptions = {}): AgentWriter {
  const { tools, textOnly = false } = options;
  const inFlightTools = new Map<string, InFlightTool>();
  const located = new Set<string>();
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

  const drainBufferedParts = (): { readonly parts: ChatsPart[]; readonly shown: string[] } => {
    const parts = bufferedParts
      .filter((part) => part.text.trim() !== "")
      .map((part): ChatsPart => ({ type: part.type, text: part.text }));
    const shown = bufferedParts.map((part) => part.item);

    bufferedParts = [];

    return { parts, shown };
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
    const { parts, shown } = drainBufferedParts();
    const usage = drainPendingUsage();

    enqueueWrite(async () => {
      const child = await result.child;

      await turn.append([...parts, call], usage, [...shown, id]);
      await turn.result({
        call: id,
        text: result.text,
        outcome: result.outcome,
        edits: edits.length === 0 ? undefined : edits,
        child,
      });
    });
  };

  const flush = async (): Promise<void> => {
    if (textOnly) {
      await writeQueue;

      return;
    }
    for (;;) {
      const { parts, shown } = drainBufferedParts();

      if (parts.length > 0) {
        const usage = drainPendingUsage();

        enqueueWrite(() => turn.append(parts, usage, shown));
      }
      await writeQueue;
      if (bufferedParts.length === 0) return;
    }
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

    // WARNING: An agent's call can reach the MCP server before the agent says it made it, so this waits a moment for the call to show up.
    async locate(name, input) {
      for (let tries = 0; tries < LOCATE_TRIES; tries++) {
        const running = [...inFlightTools];
        const [call] =
          running.find(
            ([id, tool]) =>
              !located.has(id) && tool.name === name && isDeepStrictEqual(tool.input, input),
          ) ?? [];

        if (call !== undefined) {
          located.add(call);

          return { call };
        }
        const [parent] = running.findLast(([, tool]) => tool.name === "codemode") ?? [];

        if (parent !== undefined) return { parent };
        await sleep(LOCATE_EVERY_MS);
      }

      return undefined;
    },

    compact(summary) {
      if (textOnly) return;
      const trimmed = summary.trim();

      if (trimmed === "") return;
      const { parts, shown } = drainBufferedParts();
      const usage = parts.length > 0 ? drainPendingUsage() : undefined;

      enqueueWrite(async () => {
        if (parts.length > 0) await turn.append(parts, usage, shown);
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

    flush,

    async finish() {
      if (textOnly) {
        bufferedParts = [];
        await writeQueue;

        return;
      }

      for (const id of inFlightTools.keys()) {
        commitToolResult(id, { text: MISSING_TOOL_RESULT_MESSAGE, outcome: "unknown" });
      }

      void flush();
      const unsaid = drainPendingUsage();

      if (unsaid !== undefined) enqueueWrite(() => turn.spend(unsaid));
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
