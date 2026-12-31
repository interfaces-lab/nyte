import { randomUUIDv7 } from "node:crypto";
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

/** The tool name and input shown in a chat. */
export interface AgentCall {
  readonly name: string;
  readonly input?: ApiJSONObject;
}

interface AgentTool extends AgentCall {
  readonly id: string;
}

/** Output and edits to save together with a tool call. */
export interface AgentToolResult {
  readonly text: string;
  readonly outcome?: ChatsOutcome;
  readonly edits?: ChatsWrite[];
  /** The chat of the subagent the call started or waited on, once it is there. */
  readonly child?: Promise<IdChat | undefined>;
}

/** Run operations used to publish and save an agent's work. */
export type AgentWriterTurn = Pick<Turn, "progress" | "append" | "result" | "compact" | "spend">;

/** Receives live fragments and commits messages and tool results in order. */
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

interface InFlightTool extends AgentCall {
  served: boolean;
  located: boolean;
}

const NYTE_TOOL = new RegExp(`^(?:mcp_+)?${TOOLS_SERVER_NAME}[_.:/-]+(.+)$`, "u");
const LOCATE_MS = 1000;

/** Saves each call with its result before writing the next message. */
export function agentWriter(
  turn: AgentWriterTurn,
  { tools }: { tools?: Pick<AgentTools, "names" | "takeEdits"> } = {},
): AgentWriter {
  const calls = new Map<string, InFlightTool>();
  const waiting = new Set<(event: "tool" | "end") => void>();
  const buffer: BufferedPart[] = [];
  let usage: StoreUsage | undefined;
  let writes = Promise.resolve();
  let failure: Error | undefined;

  function enqueue(write: () => Promise<unknown>) {
    writes = writes.then(async () => {
      if (failure) return;
      try {
        await write();
      } catch (error) {
        failure =
          error instanceof Error
            ? error
            : new Error("A write to the run was refused.", { cause: error });
      }
    });
  }

  function append(call?: { id: string; result: AgentToolResult }) {
    const parts: ChatsPart[] = [];
    const shown: string[] = [];
    for (const { item, type, text } of buffer) {
      shown.push(item);
      if (text.trim()) parts.push({ type, text });
    }
    buffer.length = 0;
    let edits: ChatsWrite[] | undefined;
    if (call) {
      const { id, result } = call;
      const tool = calls.get(id);
      calls.delete(id);
      const added = tool?.served && tools ? tools.takeEdits() : [];
      edits = [...(result.edits ?? []), ...added];
      parts.push({ type: "tool_call", id, name: tool?.name ?? "tool", input: tool?.input ?? {} });
      shown.push(id);
    }
    if (!parts.length) return;
    const spent = usage;
    usage = undefined;
    enqueue(async () => {
      const child = await call?.result.child;
      await turn.append(parts, spent, shown);
      if (!call) return;
      const { text, outcome } = call.result;
      await turn.result({
        call: call.id,
        text,
        outcome,
        child,
        edits: edits?.length ? edits : undefined,
      });
    });
  }

  async function flush() {
    do {
      if (buffer.length) append();
      await writes;
    } while (buffer.length);
  }

  function match(name: string, input: ApiJSONObject): ToolPlace | undefined {
    let parent: string | undefined;
    for (const [id, tool] of calls) {
      if (!tool.located && tool.name === name && isDeepStrictEqual(tool.input, input)) {
        tool.located = true;
        return { kind: "call", id };
      }
      if (tool.name === "codemode") parent = id;
    }
    return parent === undefined ? undefined : { kind: "parent", id: parent };
  }

  return {
    ...bufferText(turn, buffer),
    tool(call) {
      const { id } = call;
      const previous = calls.get(id);
      const candidate = NYTE_TOOL.exec(call.name)?.[1];
      const served = candidate !== undefined && tools?.names.has(candidate) !== false;
      const name = served ? candidate : call.name || previous?.name || "tool";
      const input = call.input ?? previous?.input;
      if (previous?.name === name && isDeepStrictEqual(previous.input, input)) {
        previous.served ||= served;
        return;
      }
      calls.set(id, {
        name,
        input,
        served: served || !!previous?.served,
        located: !!previous?.located,
      });
      turn.progress(id, "tool", "", { name, input });
      for (const check of waiting) check("tool");
    },
    toolOutput(id, delta) {
      if (delta && calls.has(id)) turn.progress(id, "tool", delta);
    },
    toolResult: (id, result) => append({ id, result }),

    // WARNING: The MCP request can arrive before the agent announces the corresponding call.
    async locate(name, input) {
      const found = match(name, input);
      if (found) return found;
      return new Promise((resolve) => {
        const timer = setTimeout(() => check("end"), LOCATE_MS);
        function check(event: "tool" | "end") {
          const place = match(name, input);
          if (!place && event !== "end") return;
          clearTimeout(timer);
          waiting.delete(check);
          resolve(place);
        }
        waiting.add(check);
      });
    },
    compact(summary) {
      const text = summary.trim();
      if (!text) return;
      append();
      enqueue(() => turn.compact(text));
    },
    usage(next) {
      usage = addUsage(usage, next);
    },
    flush,
    async finish() {
      for (const check of waiting) check("end");
      for (const id of calls.keys()) {
        append({
          id,
          result: {
            text: "The agent ended the turn without a result for this tool.",
            outcome: "unknown",
          },
        });
      }
      await flush();
      const unsaid = usage;
      usage = undefined;
      if (unsaid) enqueue(() => turn.spend(unsaid));
      await writes;
      if (failure && !(failure instanceof ServerError && failure.code === "ended")) throw failure;
    },
  };
}

/** Collects a compaction's text without recording its intermediate tools or usage. */
export function summaryWriter(turn: Pick<Turn, "progress">): AgentWriter {
  const buffer: BufferedPart[] = [];
  return {
    ...bufferText(turn, buffer),
    tool() {},
    toolOutput() {},
    toolResult() {},
    async locate() {
      return undefined;
    },
    compact() {},
    usage() {},
    async flush() {},
    async finish() {
      buffer.length = 0;
    },
  };
}

function bufferText(turn: Pick<Turn, "progress">, buffer: BufferedPart[]) {
  function push(type: BufferedPart["type"], delta: string) {
    if (!delta) return;
    let last = buffer.at(-1);
    if (last?.type !== type) {
      last = { type, item: `${type}_${randomUUIDv7()}`, text: "" };
      buffer.push(last);
    }
    last.text += delta;
    turn.progress(last.item, type, delta);
  }
  return {
    text: (delta: string) => push("text", delta),
    thinking: (delta: string) => push("thinking", delta),
    takeText() {
      const text = buffer
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("");
      buffer.length = 0;
      return text;
    },
  };
}

/** Sums only the usage fields that at least one report includes. */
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
