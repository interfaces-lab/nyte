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

export function snapshotFiles(item: Json, cwd: string): Map<string, string> {
  const snapshot = new Map<string, string>();

  for (const change of records(item["changes"])) {
    const file = path.resolve(cwd, str(change["path"]) ?? "");
    const text = readFileText(file);

    if (text !== undefined) snapshot.set(file, text);
  }

  return snapshot;
}

export function readFileChangeEdits(
  item: Json,
  cwd: string,
  snapshot: Map<string, string>,
): ChatsWrite[] {
  return records(item["changes"]).flatMap((change) => {
    const kind = record(change["kind"]);
    const file = path.resolve(cwd, str(change["path"]) ?? "");
    const moved = nonEmpty(kind?.["move_path"]);
    const to = moved === undefined ? file : path.resolve(cwd, moved);
    const edits: ChatsWrite[] =
      to === file
        ? [
            {
              path: file,
              old_text: readBefore(change, file, file, snapshot),
              new_text: kind?.["type"] === "delete" ? undefined : readFileText(file),
            },
          ]
        : [
            { path: file, old_text: readBefore(change, file, to, snapshot) },
            { path: to, new_text: readFileText(to) },
          ];

    return edits.filter((edit) => edit.old_text !== undefined || edit.new_text !== undefined);
  });
}

function readBefore(
  change: Json,
  file: string,
  now: string,
  snapshot: ReadonlyMap<string, string>,
): string | undefined {
  const diff = str(change["diff"]) ?? "";
  const kind = record(change["kind"])?.["type"];

  if (kind === "add") return undefined;
  if (diff === "") return snapshot.get(file);
  if (kind === "delete") return snapshot.get(file) ?? diff;
  const after = readFileText(now);

  return (
    (after === undefined ? undefined : undoHunks(after, readHunks(diff))) ?? snapshot.get(file)
  );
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
