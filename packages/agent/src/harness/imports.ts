import { readFile } from "node:fs/promises";
import path from "node:path";
import { zstdDecompressSync } from "node:zlib";
import type { ApiJSONObject, ChatsPart, ImportsSaid, ServiceHandlers } from "@nyte-ai/sdk/server";
import type { AgentToolResult, AgentWriter } from "../agents/writer.ts";
import { nonEmpty, num, parseJson, record, records, str, strings } from "../read.ts";
import type { Json } from "../read.ts";
import { readCompactSummary, writeSubagentMessage } from "./claude-messages.ts";
import { buildToolResult, extractToolCall } from "./codex-items.ts";

/** What a session said, as imports.read sends it, and the model it last answered with. */
export interface Transcript {
  readonly said: readonly ImportsSaid[];
  readonly model?: string;
}

const RESULT_BYTES = 64 * 1024;
const NO_RESULT = "The agent ended the turn without a result for this tool.";
const COMPACTED = "Codex compacted the conversation here.";
const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/gu;
const COMMAND_NAME = /<command-name>([\s\S]*?)<\/command-name>/u;
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/u;
const BASH_INPUT = /^<bash-input>([\s\S]*?)<\/bash-input>/u;
const CLAUDE_OWN = [
  "<local-command-",
  "<bash-stdout",
  "<bash-stderr",
  "[Request interrupted",
  "<command-message>",
  "<task-notification>",
];
const SHELLS = new Set(["shell", "container.exec", "exec_command", "shell_command"]);

/** Serves imports.read: reads a session of Claude Code or Codex as the messages a run of it would have saved. The server sends only those two agents, and refuses a session with nothing to show. */
export function importsService(): ServiceHandlers<"imports"> {
  return {
    async "imports.read"({ provider, id, path: file, folder }, { emit }) {
      const { said, model } =
        provider === "claude-code"
          ? await readClaudeSession(id)
          : await readCodexRollout(file, folder);

      for (const each of said) emit(each);

      return model === undefined ? {} : { model };
    },
  };
}

interface TranscriptWriter extends AgentWriter {
  /** Sets when what is written next was written in the session, unless ms is NaN. */
  at(ms: number): void;
  /** One of the owner's messages, after what was said before it. */
  user(text: string): void;
  readonly said: ImportsSaid[];
}

/** An agent writer that keeps what a run would have saved, in the same shape: each tool call ends an assistant message, and its result follows it. */
export function transcriptWriter(): TranscriptWriter {
  const said: ImportsSaid[] = [];
  const open = new Map<string, { readonly name: string; readonly input: ApiJSONObject }>();
  let parts: ChatsPart[] = [];
  let at = 0;

  const add = (type: "text" | "thinking", delta: string): void => {
    const last = parts.at(-1);

    if (last?.type === type) parts[parts.length - 1] = { type, text: `${last.text ?? ""}${delta}` };
    else parts.push({ type, text: delta });
  };
  const drain = (): ChatsPart[] => {
    const kept = parts.filter((part) => part.text?.trim() !== "");

    parts = [];

    return kept;
  };
  const flush = (): Promise<void> => {
    const kept = drain();

    if (kept.length > 0) said.push({ at, role: "assistant", parts: kept });

    return Promise.resolve();
  };
  const toolResult = (id: string, result: AgentToolResult): void => {
    const call = open.get(id);

    if (call === undefined) return;
    open.delete(id);
    said.push(
      { at, role: "assistant", parts: [...drain(), { type: "tool_call", id, ...call }] },
      {
        at,
        role: "tool",
        call: id,
        parts: result.text === "" ? [] : [{ type: "text", text: clip(result.text) }],
        outcome: result.outcome ?? "ok",
      },
    );
  };
  const settle = (): void => {
    for (const id of open.keys()) toolResult(id, { text: NO_RESULT, outcome: "unknown" });
    void flush();
  };

  return {
    said,
    at(ms) {
      if (Number.isFinite(ms)) at = ms;
    },
    user(text) {
      settle();
      said.push({ at, role: "user", parts: [{ type: "text", text }] });
    },
    text: (delta) => add("text", delta),
    thinking: (delta) => add("thinking", delta),
    tool({ id, name, input }) {
      open.set(id, { name, input: input ?? open.get(id)?.input ?? {} });
    },
    toolOutput: () => undefined,
    toolResult,
    locate: () => Promise.resolve(undefined),
    compact(summary) {
      const text = summary.trim();

      if (text === "") return;
      settle();
      said.push({ at, role: "compaction", parts: [{ type: "text", text }] });
    },
    usage: () => undefined,
    takeText: () => "",
    flush,
    finish() {
      settle();

      return Promise.resolve();
    },
  };
}

function clip(text: string): string {
  const bytes = Buffer.byteLength(text);

  if (bytes <= RESULT_BYTES) return text;
  const kept = Buffer.from(text)
    .subarray(0, RESULT_BYTES)
    .toString()
    .replace(/\uFFFD$/u, "");

  return `${kept}\n\n[The output was ${bytes} bytes and was cut here.]`;
}

/** What the owner wrote in a user message of Claude Code: the text, or a command as they typed it. Empty for what Claude Code wrote there itself. */
export function claudePrompt(text: string): string {
  const said = text.replaceAll(SYSTEM_REMINDER, "").trim();
  const command = COMMAND_NAME.exec(said)?.[1]?.trim();

  if (command !== undefined) {
    const args = COMMAND_ARGS.exec(said)?.[1]?.trim() ?? "";

    return args === "" ? command : `${command} ${args}`;
  }
  const bash = BASH_INPUT.exec(said)?.[1];

  if (bash !== undefined) return `!${bash.trim()}`;

  return CLAUDE_OWN.some((own) => said.startsWith(own)) ? "" : said;
}

/** Reads a Claude Code session the way Claude Code goes on from it: the Agent SDK follows the conversation to its last message and leaves out Claude Code's own records. Each record then goes through the converter the live harness uses. */
export async function readClaudeSession(id: string): Promise<Transcript> {
  const { getSessionMessages } = await import("@anthropic-ai/claude-agent-sdk");
  const writer = transcriptWriter();
  let model: string | undefined;

  for (const message of await getSessionMessages(id)) {
    const sent = record(message) ?? {};
    const content = record(sent["message"])?.["content"];

    writer.at(Date.parse(str(sent["timestamp"]) ?? ""));
    if (message.type === "assistant") {
      const used = nonEmpty(record(sent["message"])?.["model"]);

      if (used !== undefined && !used.startsWith("<")) model = used;
      writeSubagentMessage(writer, sent, () => ({}));
    } else if (message.type === "user") {
      if (sent["isCompactSummary"] === true) {
        writer.compact(readCompactSummary({ ...sent, isSynthetic: true }) ?? "");
        continue;
      }
      if (sent["is_meta"] === true) continue;
      writeSubagentMessage(writer, sent, () => ({}));
      const blocks =
        typeof content === "string" ? [{ type: "text", text: content }] : records(content);
      const prompt = claudePrompt(
        blocks
          .filter((block) => block["type"] === "text")
          .map((block) => str(block["text"]) ?? "")
          .join("\n\n"),
      );

      if (prompt !== "") writer.user(prompt);
    }
  }
  await writer.finish();

  return { said: writer.said, model };
}

/** Reads a Codex rollout. Its records are what Codex saved of the conversation, not the items the app server streams, so each call is first put in the shape of the item the live harness converts. */
export async function readCodexRollout(file: string, folder: string): Promise<Transcript> {
  const raw = await readFile(file);
  const text = (file.endsWith(".zst") ? zstdDecompressSync(raw) : raw).toString();
  const writer = transcriptWriter();
  const pending = new Map<string, Json>();
  let cwd = folder;
  let model: string | undefined;

  const call = (id: string, item: Json): void => {
    const made = extractToolCall(item);

    if (made === undefined) return;
    pending.set(id, item);
    writer.tool({ id, ...made });
  };

  // WARNING: a rollout of Codex now saves each item it completes, the owner's messages among them, beside the model's own records of the same calls, so only one of the two is read. An older one has a few such items at most, and never a message.
  const completed = text
    .split("\n")
    .some(
      (line) =>
        line.includes('"item_completed"') &&
        record(record(parseJson(line)?.["payload"])?.["item"])?.["type"] === "UserMessage",
    );

  for (const line of text.split("\n")) {
    const parsed = parseJson(line);
    const payload = record(parsed?.["payload"]);

    if (parsed === undefined || payload === undefined) continue;
    writer.at(Date.parse(str(parsed["timestamp"]) ?? ""));
    switch (parsed["type"]) {
      case "turn_context":
        model = nonEmpty(payload["model"]) ?? model;
        cwd = nonEmpty(payload["cwd"]) ?? cwd;
        break;
      case "compacted":
        writer.compact(nonEmpty(payload["message"]) ?? COMPACTED);
        break;
      case "event_msg":
        if (payload["type"] === "item_completed") {
          if (completed) readCompleted(record(payload["item"]) ?? {});
        } else if (payload["type"] === "user_message" && !completed) {
          const said = str(payload["message"])?.trim() ?? "";

          if (said !== "") writer.user(said);
        }
        break;
      case "response_item":
        if (!completed) readResponseItem(payload);
        break;
      default:
        break;
    }
  }
  await writer.finish();

  return { said: writer.said, model };

  function readCompleted(item: Json): void {
    const id = nonEmpty(item["id"]) ?? "";
    const texts = (key: string): string =>
      records(item[key])
        .map((part) => str(part["text"]) ?? "")
        .join("\n\n");

    switch (item["type"]) {
      case "UserMessage": {
        const said = texts("content").trim();

        if (said !== "") writer.user(said);
        return;
      }
      case "AgentMessage":
        writer.text(texts("content"));
        void writer.flush();
        return;
      case "Reasoning": {
        const summary = strings(item["summary_text"]).join("\n\n");

        if (summary.trim() !== "") writer.thinking(summary);
        return;
      }
      default: {
        const threadItem = toThreadItem(item, cwd);
        const made = threadItem && extractToolCall(threadItem);

        if (threadItem === undefined || made === undefined) return;
        writer.tool({ id, ...made });
        writer.toolResult(id, buildToolResult(threadItem));
      }
    }
  }

  function readResponseItem(item: Json): void {
    const id = nonEmpty(item["call_id"]) ?? nonEmpty(item["id"]) ?? "";

    switch (item["type"]) {
      case "message":
        if (item["role"] !== "assistant") return;
        writer.text(
          records(item["content"])
            .map((part) => str(part["text"]) ?? "")
            .join(""),
        );
        void writer.flush();
        return;
      case "reasoning": {
        const summary = records(item["summary"])
          .map((part) => str(part["text"]) ?? "")
          .join("\n\n");

        if (summary.trim() !== "") writer.thinking(summary);
        return;
      }
      case "function_call": {
        const name = str(item["name"]) ?? "tool";
        const args = parseJson(str(item["arguments"]) ?? "") ?? {};

        call(id, functionItem(name, args, cwd));
        return;
      }
      case "custom_tool_call":
        call(
          id,
          item["name"] === "apply_patch"
            ? patchItem(str(item["input"]) ?? "", cwd)
            : { type: "dynamicToolCall", tool: item["name"], arguments: { input: item["input"] } },
        );
        return;
      case "local_shell_call": {
        const action = record(item["action"]) ?? {};

        call(id, commandItem(action["command"], nonEmpty(action["working_directory"]) ?? cwd));
        return;
      }
      case "web_search_call": {
        const action = record(item["action"]) ?? {};
        const searched = { type: "webSearch", query: action["query"] ?? action["url"] };

        call(id, searched);
        writer.toolResult(id, { text: str(searched.query) ?? "", outcome: "ok" });
        pending.delete(id);
        return;
      }
      case "function_call_output":
      case "custom_tool_call_output": {
        const called = pending.get(id);

        if (called === undefined) return;
        pending.delete(id);
        writer.toolResult(id, readOutput(called, item["output"]));
        break;
      }
      default:
        break;
    }
  }
}

const COMMAND_ACTIONS = new Map([
  ["read", "read"],
  ["list_files", "listFiles"],
  ["search", "search"],
]);

/** An item Codex saved as it completed it, in the shape the app server streams it to the live harness. */
export function toThreadItem(item: Json, cwd: string): Json | undefined {
  const status = str(item["status"]);

  switch (item["type"]) {
    case "CommandExecution": {
      const command = commandItem(item["command"], nonEmpty(item["cwd"]) ?? cwd);
      const actions = records(item["parsed_cmd"]).map((action) => ({
        ...action,
        type: COMMAND_ACTIONS.get(str(action["type"]) ?? "") ?? "unknown",
      }));

      return {
        ...command,
        commandActions: actions,
        aggregatedOutput: item["aggregated_output"],
        exitCode: item["exit_code"],
        status,
      };
    }
    case "FileChange":
      return {
        type: "fileChange",
        status,
        changes: Object.entries(record(item["changes"]) ?? {}).map(([file, change]) => ({
          path: path.resolve(cwd, file),
          kind: {
            type: str(record(change)?.["type"]),
            move_path: nonEmpty(record(change)?.["move_path"]),
          },
          diff: str(record(change)?.["unified_diff"]) ?? "",
        })),
      };
    case "McpToolCall":
      return { ...item, type: "mcpToolCall" };
    case "ImageView":
      return { type: "imageView", path: item["path"] };
    case "Extension":
      return item["kind"] === "web.search"
        ? { type: "webSearch", query: item["query"], result: item["results"] }
        : undefined;
    case "CollabAgentToolCall":
      return {
        type: "collabAgentToolCall",
        tool: (str(item["tool"]) ?? "agent").replaceAll(/_([a-z])/gu, (_, letter: string) =>
          letter.toUpperCase(),
        ),
        status,
      };
    default:
      return undefined;
  }
}

function functionItem(name: string, args: Json, cwd: string): Json {
  const workdir = nonEmpty(args["workdir"]) ?? cwd;

  if (SHELLS.has(name)) return commandItem(args["command"] ?? args["cmd"], workdir);
  if (name === "apply_patch") return patchItem(str(args["input"]) ?? "", cwd);
  if (name === "view_image") return { type: "imageView", path: args["path"] };

  return { type: "dynamicToolCall", tool: name, arguments: args };
}

function commandItem(command: unknown, cwd: string): Json {
  const words = Array.isArray(command) ? command.map(String) : [];
  const line =
    typeof command === "string"
      ? command
      : words.length === 3 &&
          /^(?:ba|z)?sh$/u.test(path.basename(words[0] ?? "")) &&
          /^-l?c$/u.test(words[1] ?? "")
        ? (words[2] ?? "")
        : words.join(" ");

  return { type: "commandExecution", command: line, cwd, commandActions: [] };
}

function patchItem(patch: string, cwd: string): Json {
  const changes: Json[] = [];

  for (const line of patch.split("\n")) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+)$/u.exec(line);
    const moved = /^\*\*\* Move to: (.+)$/u.exec(line);
    const last = changes.at(-1);

    if (header !== null) {
      changes.push({
        path: path.resolve(cwd, header[2] ?? ""),
        kind: { type: header[1]?.toLowerCase() },
        diff: "",
      });
    } else if (moved !== null && last !== undefined) {
      last["kind"] = { ...record(last["kind"]), move_path: path.resolve(cwd, moved[1] ?? "") };
    } else if (last !== undefined && !line.startsWith("*** End Patch")) {
      last["diff"] = `${str(last["diff"]) ?? ""}${line}\n`;
    }
  }

  return { type: "fileChange", changes, status: "completed" };
}

function readOutput(item: Json, output: unknown): AgentToolResult {
  const wrapped = record(output) ?? parseJson(str(output) ?? "");
  const text =
    str(output) !== undefined && wrapped?.["output"] === undefined
      ? (str(output) ?? "")
      : (str(wrapped?.["output"]) ?? str(wrapped?.["content"]) ?? JSON.stringify(output ?? ""));
  const failed = wrapped?.["success"] === false;

  if (item["type"] === "commandExecution") {
    const exitCode =
      num(record(wrapped?.["metadata"])?.["exit_code"]) ??
      num(Number(/(?:Process exited with code|Exit code:) (-?\d+)/u.exec(text)?.[1] ?? Number.NaN));

    return buildToolResult({
      ...item,
      aggregatedOutput: text,
      exitCode,
      status: failed ? "failed" : "completed",
    });
  }
  if (item["type"] === "fileChange") {
    return buildToolResult({ ...item, status: failed ? "failed" : "completed" });
  }

  return { text, outcome: failed ? "error" : "ok" };
}
