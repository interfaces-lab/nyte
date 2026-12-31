import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ChatsLiveKind, ChatsWrite } from "@nyte-ai/sdk/server";
import type { AgentCall, AgentToolResult, AgentWriter } from "../agents/writer.ts";
import { nonEmpty, num, record, records, str } from "../read.ts";
import type { Json } from "../read.ts";
import { transportWatch } from "./grok-build-failures.ts";
import type { SessionEvents, SubagentChat } from "./harness.ts";
import { readFileText } from "./harness.ts";
import { readHunks, undoHunks } from "./hunks.ts";

/** Shows a Grok Build run's interaction updates in a chat. */
export interface GrokView {
  hear(update: Json): void;
  /** The transport error the agent's last message was, when that message said nothing else. */
  transportFailure(): string | undefined;
  /** Whether the agent said anything of its own. */
  readonly said: boolean;
  /** Ends the background subagents no `task-ended` told of, which a run that finished has waited for and told the agent of. */
  settleBackground(): void;
  /** Ends the subagents still going, as their turn ended without them. */
  end(error: string): void;
}

interface Target {
  readonly writer: AgentWriter;
  readonly cwd: string;
  readonly events?: SessionEvents;
  progress?(item: string, kind: ChatsLiveKind, text: string): void;
}

interface Subagent {
  readonly chat: SubagentChat | undefined;
  readonly view: GrokView | undefined;
  background: boolean;
  sdkAgentId: string | undefined;
}

type ToolUpdateType = "tool-call-started" | "partial-tool-call" | "tool-call-completed";

const FILE_TOOLS: ReadonlySet<string> = new Set(["write", "edit", "delete"]);

/** A view that writes text, thinking, tool calls with their edits, plans and Task subagents to `target`. */
export function grokView(target: Target): GrokView {
  const { writer, cwd, events } = target;
  const before = new Map<string, string | undefined>();
  const subagents = new Map<string, Subagent>();
  let watch = transportWatch();
  let speaking = false;
  let said = false;
  let lastShell: string | undefined;

  const heardTask = (id: string, type: ToolUpdateType, toolCall: Json, args: Json): void => {
    if (type === "partial-tool-call") return;
    let subagent = subagents.get(id);

    if (subagent === undefined) {
      const title = nonEmpty(args["description"]) ?? "Subagent";
      const task = str(args["prompt"]) ?? "";
      const model = nonEmpty(args["model"]);
      const chat = events?.subagent(id, {
        call: id,
        title,
        task,
        ...(model === undefined ? {} : { model }),
        background: false,
      });

      writer.tool({ id, name: "delegate", input: { title, task } });
      subagent = {
        chat,
        view: chat && grokView({ writer: chat.writer, cwd }),
        background: false,
        sdkAgentId: undefined,
      };
      subagents.set(id, subagent);
    }
    if (type !== "tool-call-completed" || subagent.background) return;
    const result = record(toolCall["result"]);
    const value = record(result?.["value"]);
    const error = result?.["status"] === "error" ? describeError(result["error"]) : undefined;

    subagent.background = error === undefined && value?.["isBackground"] === true;
    subagent.sdkAgentId = nonEmpty(value?.["agentId"]);
    if (!subagent.background) {
      subagents.delete(id);
      subagent.chat?.end({ ...(error === undefined ? {} : { error }), told: true });
    }
    writer.toolResult(id, {
      text: error ?? (subagent.background ? "Working in the background." : readTaskReport(value)),
      outcome: error === undefined ? "ok" : "error",
      child: subagent.chat?.opened,
    });
  };

  const findTask = (update: Json): [string, Subagent] | undefined => {
    const call = str(update["callId"]) ?? "";
    const known = subagents.get(call);

    if (known !== undefined) return [call, known];
    const agent = nonEmpty(update["agentId"]);

    return agent === undefined
      ? undefined
      : subagents.entries().find(([, each]) => each.sdkAgentId === agent);
  };

  const heardTool = (type: ToolUpdateType, update: Json): void => {
    const id = nonEmpty(update["callId"]);
    const toolCall = record(update["toolCall"]);
    const tool = nonEmpty(toolCall?.["type"]);

    if (id === undefined || toolCall === undefined || tool === undefined) return;
    const args = record(toolCall["args"]) ?? {};

    if (tool === "task") {
      heardTask(id, type, toolCall, args);

      return;
    }
    const file = nonEmpty(args["path"]);

    if (FILE_TOOLS.has(tool) && file !== undefined && !before.has(id)) {
      before.set(id, readFileText(path.resolve(cwd, file)));
    }
    if (tool === "shell") lastShell = id;
    writer.tool({ id, ...nyteCall(tool, args, cwd) });
    if (type !== "tool-call-completed") return;
    const snapshot = before.get(id);

    before.delete(id);
    writer.toolResult(id, readToolResult(tool, toolCall, args, cwd, snapshot));
  };

  return {
    get said() {
      return said;
    },

    hear(update) {
      const type = update["type"];

      if (type !== "text-delta") speaking = false;
      switch (type) {
        case "text-delta": {
          const text = str(update["text"]) ?? "";

          if (!speaking) watch = transportWatch();
          speaking = true;
          said ||= text.trim() !== "";
          watch.push(text);
          writer.text(text);
          break;
        }
        case "thinking-delta":
          writer.thinking(str(update["text"]) ?? "");
          break;
        case "tool-call-started":
        case "partial-tool-call":
        case "tool-call-completed":
          heardTool(type, update);
          break;
        case "tool-call-delta":
          findTask(update)?.[1].view?.hear(record(update["taskUpdate"]) ?? {});
          break;
        case "task-ended": {
          const [id, subagent] = findTask(update) ?? [];
          const error = nonEmpty(update["error"]);

          if (id === undefined || subagent?.background !== true) break;
          subagents.delete(id);
          subagent.chat?.end({ ...(error === undefined ? {} : { error }), told: true });
          break;
        }
        case "shell-tool-call-delta": {
          const id = nonEmpty(update["callId"]);

          if (id !== undefined) writer.toolOutput(id, str(update["content"]) ?? "");
          break;
        }
        case "shell-output-delta": {
          const event = record(update["event"]);
          const id = nonEmpty(event?.["toolCallId"]) ?? lastShell;
          const output = event?.["case"] === "stdout" || event?.["case"] === "stderr";

          if (id !== undefined && output) {
            writer.toolOutput(id, str(record(event["value"])?.["data"]) ?? "");
          }
          break;
        }
        case "turn-ended": {
          const usage = record(update["usage"]);

          if (usage !== undefined) {
            writer.usage({
              input: num(usage["inputTokens"]),
              output: num(usage["outputTokens"]),
              cache_read: num(usage["cacheReadTokens"]),
              cache_write: num(usage["cacheWriteTokens"]),
            });
          }
          break;
        }
        case "summary-started":
          target.progress?.(`compaction_${randomUUID()}`, "compaction", "");
          break;
        case "summary":
          writer.compact(str(update["summary"]) ?? "");
          break;
      }
    },

    transportFailure: () => watch.failure(),

    settleBackground() {
      for (const [id, { chat, background }] of subagents) {
        if (!background) continue;
        subagents.delete(id);
        chat?.end({ told: true });
      }
    },

    end(error) {
      for (const { chat } of subagents.values()) chat?.end({ error, told: true });
      subagents.clear();
    },
  };
}

function describeError(error: unknown): string {
  return (
    nonEmpty(record(error)?.["message"]) ?? nonEmpty(error) ?? JSON.stringify(error ?? "failed")
  );
}

function readTaskReport(value: Json | undefined): string {
  const said = records(value?.["conversationSteps"]).flatMap((step) => {
    const text =
      step["type"] === "assistantMessage"
        ? record(step["message"])?.["text"]
        : record(step["assistantMessage"])?.["text"];

    return nonEmpty(text) ?? [];
  });

  return said.at(-1) ?? str(value?.["resultSuffix"]) ?? "";
}

function nyteCall(tool: string, args: Json, cwd: string): AgentCall {
  const at = (key: string): string | undefined => {
    const named = nonEmpty(args[key]);

    return named === undefined ? undefined : path.resolve(cwd, named);
  };

  switch (tool) {
    case "shell":
      return { name: "shell", input: { command: args["command"], cwd: at("workingDirectory") } };
    case "read":
      return { name: "read", input: { path: at("path") } };
    case "write":
      return { name: "edit", input: { path: at("path"), new: args["fileText"] } };
    case "edit":
    case "delete":
      return { name: "edit", input: { path: at("path") } };
    case "ls":
      return { name: "list", input: { path: at("path") } };
    case "grep":
      return { name: "search", input: { query: args["pattern"], path: at("path") } };
    case "glob":
      return {
        name: "find_files",
        input: { pattern: args["globPattern"], path: at("targetDirectory") },
      };
    case "semSearch":
      return { name: "search", input: { query: args["query"] } };
    case "updateTodos":
      return {
        name: "update_plan",
        input: {
          plan: records(args["todos"]).map((todo) => ({
            step: todo["content"],
            status: todo["status"] === "inProgress" ? "in_progress" : todo["status"],
          })),
        },
      };
    case "createPlan":
      return { name: "ExitPlanMode", input: { plan: args["plan"] } };
    case "mcp":
      return {
        name: `mcp__${nonEmpty(args["providerIdentifier"]) ?? "mcp"}__${nonEmpty(args["toolName"]) ?? "tool"}`,
        input: record(args["args"]) ?? {},
      };
    default:
      return { name: tool, input: args };
  }
}

function readToolResult(
  tool: string,
  toolCall: Json,
  args: Json,
  cwd: string,
  snapshot: string | undefined,
): AgentToolResult {
  const result = record(toolCall["result"]);
  const value = record(result?.["value"]) ?? {};

  if (result?.["status"] === "error") {
    return { text: describeError(result["error"]), outcome: "error" };
  }
  switch (tool) {
    case "shell": {
      const exitCode = num(value["exitCode"]);

      return {
        text: [value["stdout"], value["stderr"]].flatMap((part) => nonEmpty(part) ?? []).join("\n"),
        outcome: exitCode === undefined || exitCode === 0 ? "ok" : "error",
      };
    }
    case "mcp":
      return {
        text: records(value["content"])
          .flatMap((part) => str(record(part["text"])?.["text"]) ?? [])
          .join("\n"),
        outcome: value["isError"] === true ? "error" : "ok",
      };
    case "write":
    case "edit":
    case "delete": {
      const file = nonEmpty(args["path"]);

      return {
        text: str(value["diffString"]) ?? `${tool} ${file ?? ""}`.trim(),
        edits:
          file === undefined ? [] : readEdits(tool, path.resolve(cwd, file), args, value, snapshot),
        outcome: "ok",
      };
    }
    case "updateTodos":
      return { text: "Plan updated", outcome: "ok" };
    default:
      return { text: result === undefined ? "" : JSON.stringify(value), outcome: "ok" };
  }
}

function readEdits(
  tool: string,
  file: string,
  args: Json,
  value: Json,
  snapshot: string | undefined,
): ChatsWrite[] {
  if (tool === "delete") return snapshot === undefined ? [] : [{ path: file, old_text: snapshot }];
  const after = (tool === "write" ? str(args["fileText"]) : undefined) ?? readFileText(file);

  if (after === undefined) return [];
  if (tool === "write") {
    return [
      { path: file, ...(snapshot === undefined ? {} : { old_text: snapshot }), new_text: after },
    ];
  }
  const diff = str(value["diffString"]);
  const old = (diff === undefined ? undefined : undoHunks(after, readHunks(diff))) ?? snapshot;

  return old === undefined || old === after ? [] : [{ path: file, old_text: old, new_text: after }];
}
