import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import type { ChatsWrite } from "@nyte-ai/sdk/server";
import type { AgentToolResult } from "../agents/writer.ts";
import { nonEmpty, num, record, records, str } from "../read.ts";
import type { Json } from "../read.ts";
import { extractContentText, readFileText } from "./harness.ts";
import { readHunks, undoHunks } from "./hunks.ts";

function commandCall(item: Json): { readonly name: string; readonly input: Json } {
  const cwd = nonEmpty(item["cwd"]);
  const command = { command: item["command"], cwd };
  const actions = records(item["commandActions"]);
  const [action] = actions;
  const file = nonEmpty(action?.["path"]);
  const at = file === undefined || cwd === undefined ? file : path.resolve(cwd, file);

  if (
    file !== undefined &&
    actions.every((each) => each["type"] === "read" && each["path"] === file)
  ) {
    return { name: "read", input: { path: at, ...command } };
  }
  if (actions.length !== 1) return { name: "shell", input: command };
  if (action?.["type"] === "listFiles") return { name: "list", input: { path: at, ...command } };
  if (action?.["type"] === "search" && nonEmpty(action["query"]) !== undefined) {
    return { name: "search", input: { query: action["query"], path: at, ...command } };
  }

  return { name: "shell", input: command };
}

const NYTE_TOOL_BY_COLLAB_TOOL = new Map([
  ["spawnAgent", "delegate"],
  ["sendInput", "send"],
  ["sendMessage", "send"],
  ["followupTask", "send"],
  ["interruptAgent", "stop"],
  ["closeAgent", "stop"],
]);

export const OUTCOME_BY_ENDED_AGENT_STATUS = new Map<string, AgentToolResult["outcome"]>([
  ["completed", "ok"],
  ["interrupted", "stopped"],
  ["shutdown", "stopped"],
  ["errored", "error"],
  ["notFound", "error"],
]);

export function extractToolCall(
  item: Json,
): { readonly name: string; readonly input: Json } | undefined {
  switch (item["type"]) {
    case "commandExecution":
      return commandCall(item);
    case "fileChange":
      return {
        name: "edit",
        input: { path: str(records(item["changes"])[0]?.["path"]), changes: item["changes"] },
      };
    case "mcpToolCall":
      return {
        name: `mcp__${nonEmpty(item["server"]) ?? "mcp"}__${nonEmpty(item["tool"]) ?? "tool"}`,
        input: record(item["arguments"]) ?? {},
      };
    case "dynamicToolCall":
      return { name: nonEmpty(item["tool"]) ?? "tool", input: record(item["arguments"]) ?? {} };
    case "collabAgentToolCall": {
      const tool = nonEmpty(item["tool"]) ?? "agent";

      if (tool === "wait") return { name: "await", input: {} };

      return { name: NYTE_TOOL_BY_COLLAB_TOOL.get(tool) ?? tool, input: { task: item["prompt"] } };
    }
    case "webSearch":
      return { name: "web_search", input: { query: item["query"] } };
    case "imageView":
      return { name: "read", input: { path: item["path"] } };
    default:
      return undefined;
  }
}

/** The files a patch changed. `turnDiff` is the turn's diff after it, which alone tells a file it made from one it wrote over, and `written` what the turn's earlier patches left in each file. */
export function readFileChangeEdits(
  item: Json,
  cwd: string,
  roots: readonly string[],
  turnDiff: string,
  written: ReadonlyMap<string, string>,
): ChatsWrite[] {
  const sections = turnDiff.split(/^(?=diff --git )/mu);
  const show = (file: string): string => {
    const inside = roots.find((folder) => file.startsWith(`${folder}/`));

    return inside === undefined ? file : file.slice(inside.length + 1);
  };

  const readWritten = (from: string, to: string, after = readFileText(to)): ChatsWrite[] => {
    const find = (left: string): string | undefined =>
      sections.find((section) => section.startsWith(`diff --git a/${show(left)} b/${show(to)}\n`));
    const own = find(to);

    if (after === undefined) return [];
    // WARNING: the diff is against the turn's start, and the owner may have accepted what an earlier patch left.
    let before = written.get(to);

    if (before === undefined) {
      if (own === undefined ? find(from) !== undefined : own.includes("\nnew file mode ")) {
        return [{ path: to, new_text: after }];
      }
      before = own && undoHunks(after, readHunks(own));
    }

    return before === undefined ? [] : [{ path: to, old_text: before, new_text: after }];
  };

  return records(item["changes"]).flatMap((change): ChatsWrite[] => {
    const kind = record(change["kind"]);
    const file = path.resolve(cwd, str(change["path"]) ?? "");
    const moved = nonEmpty(kind?.["move_path"]);
    const to = moved === undefined ? file : path.resolve(cwd, moved);
    const diff = str(change["diff"]) ?? "";

    if (kind?.["type"] === "add") return readWritten(file, file, diff);
    if (kind?.["type"] === "delete") return [{ path: file, old_text: diff }];
    const after = readFileText(to);
    const before = after === undefined ? undefined : undoHunks(after, readHunks(diff));

    if (before === undefined) return [];

    return to === file
      ? [{ path: file, old_text: before, new_text: after }]
      : [{ path: file, old_text: before }, ...readWritten(file, to)];
  });
}

/** The folder a turn's diff names files from, as given and without links. Codex settles on it when the turn starts. */
export function findDiffRoots(cwd: string): readonly string[] {
  let root = cwd;

  while (!existsSync(path.join(root, ".git"))) {
    if (root === path.dirname(root)) {
      root = cwd;
      break;
    }
    root = path.dirname(root);
  }

  return existsSync(root) ? [root, realpathSync(root)] : [root];
}

export function buildToolResult(item: Json): AgentToolResult {
  const status = str(item["status"]);
  const failed = status === "failed" || status === "declined";

  switch (item["type"]) {
    case "commandExecution": {
      const exitCode = num(item["exitCode"]);

      return {
        text: str(item["aggregatedOutput"]) ?? "",
        outcome: failed || (exitCode !== undefined && exitCode !== 0) ? "error" : "ok",
      };
    }
    case "fileChange":
      return {
        text: records(item["changes"])
          .map(
            (change) =>
              `${nonEmpty(record(change["kind"])?.["type"]) ?? "update"} ${str(change["path"]) ?? ""}`,
          )
          .join("\n"),
        outcome: failed ? "error" : "ok",
      };
    case "mcpToolCall": {
      const error = str(record(item["error"])?.["message"]);

      return {
        text: error ?? extractContentText(record(item["result"])?.["content"]),
        outcome: failed || error !== undefined ? "error" : "ok",
      };
    }
    default:
      return {
        text: JSON.stringify(item["result"] ?? item["action"] ?? status ?? ""),
        outcome: failed ? "error" : "ok",
      };
  }
}
