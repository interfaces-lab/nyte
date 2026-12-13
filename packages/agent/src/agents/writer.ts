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

/** A tool an agent runs itself, as it reported it. */
export interface AgentTool {
  /** The agent's ID of the call, which its result names. */
  readonly id: string;
  readonly name: string;
  readonly input?: ApiJSONObject;
}

export interface AgentToolResult {
  readonly text: string;
  /** `ok` unless given. */
  readonly outcome?: ChatsOutcome;
  /** What the tool wrote to files, when the agent said. */
  readonly edits?: ChatsWrite[];
}

/**
 * Writes what an agent does into a run. The agent runs its own loop, so the writer only shows and
 * saves: text and thinking show as they arrive and are saved when a tool ends or the turn does; a
 * tool shows from its start and is saved with its result once it has one.
 */
export interface AgentWriter {
  text(delta: string): void;
  thinking(delta: string): void;
  /** A tool the agent started, or what is now known of one it started earlier. */
  tool(call: AgentTool): void;
  /** Output of a running tool, to show before its result. */
  toolOutput(id: string, delta: string): void;
  toolResult(id: string, result: AgentToolResult): void;
  /** Adds tokens and cost the agent reported. They are saved with the next message. */
  usage(used: StoreUsage): void;
  /** The text shown and not yet saved, taken out so that it is never saved as a message. */
  takeText(): string;
  /**
   * Saves what is left and resolves once the chat has all of it. A tool that never got a result
   * is saved with the outcome `unknown`. Rejects with the first write the server refused.
   */
  finish(): Promise<void>;
}

interface Pending {
  readonly type: "text" | "thinking";
  readonly item: string;
  text: string;
}

interface Running {
  name: string;
  input: ApiJSONObject | undefined;
  shown: string;
}

const NO_RESULT = "The agent ended the turn without a result for this tool.";

export function agentWriter(turn: Turn): AgentWriter {
  const running = new Map<string, Running>();
  let pending: Pending[] = [];
  let unsaved: StoreUsage | undefined;
  let writes = Promise.resolve();
  let failed: unknown;

  const write = (task: () => Promise<unknown>): void => {
    writes = writes.then(async () => {
      if (failed !== undefined) return;

      try {
        await task();
      } catch (error) {
        failed = error;
      }
    });
  };

  const say = (type: Pending["type"], delta: string): void => {
    if (delta === "") return;
    let last = pending.at(-1);

    if (last?.type !== type) {
      last = { type, item: `${type}_${randomUUIDv7()}`, text: "" };
      pending.push(last);
    }

    last.text += delta;
    turn.progress(last.item, type, delta);
  };

  const takeParts = (): ChatsPart[] => {
    const parts = pending
      .filter((part) => part.text.trim() !== "")
      .map((part): ChatsPart => ({ type: part.type, text: part.text }));

    pending = [];

    return parts;
  };

  const takeUsage = (): StoreUsage | undefined => {
    const used = unsaved;

    unsaved = undefined;

    return used;
  };

  const save = (id: string, result: AgentToolResult): void => {
    const tool = running.get(id);

    running.delete(id);
    const call: ChatsPart = {
      type: "tool_call",
      id,
      name: tool?.name ?? "tool",
      input: tool?.input ?? {},
    };
    const parts = [...takeParts(), call];
    const used = takeUsage();

    // WARNING: The call is saved only with its result. Nothing steered in lands while a call is open, and an agent's tool can run for an hour.
    write(async () => {
      await turn.append(parts, used);
      await turn.result({
        call: id,
        text: result.text,
        outcome: result.outcome,
        edits: result.edits === undefined || result.edits.length === 0 ? undefined : result.edits,
      });
    });
  };

  return {
    text: (delta) => say("text", delta),
    thinking: (delta) => say("thinking", delta),

    tool(call) {
      const known = running.get(call.id);
      const tool: Running = {
        name: call.name === "" ? (known?.name ?? "tool") : call.name,
        input: call.input ?? known?.input,
        shown: known?.shown ?? "",
      };
      const shows = JSON.stringify([tool.name, tool.input]);

      running.set(call.id, tool);
      if (shows === tool.shown) return;
      tool.shown = shows;
      turn.progress(call.id, "tool", "", { name: tool.name, input: tool.input });
    },

    toolOutput(id, delta) {
      if (delta !== "" && running.has(id)) turn.progress(id, "tool", delta);
    },

    toolResult: save,

    usage(used) {
      unsaved = addUsage(unsaved, used);
    },

    takeText() {
      const text = pending
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("");

      pending = [];

      return text;
    },

    async finish() {
      for (const id of running.keys()) save(id, { text: NO_RESULT, outcome: "unknown" });

      const parts = takeParts();
      const used = takeUsage();

      if (parts.length > 0) write(() => turn.append(parts, used));
      await writes;

      if (failed !== undefined && !(failed instanceof ServerError && failed.code === "ended")) {
        throw failed instanceof Error ? failed : new Error("A write to the run was refused.");
      }
    },
  };
}

/** The sum of two usages, where a count neither has stays absent. */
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
