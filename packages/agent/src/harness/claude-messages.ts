import type { AgentToolResult, AgentWriter } from "../agents/writer.ts";
import { nonEmpty, record, records, str } from "../read.ts";
import type { Json } from "../read.ts";
import { extractContentText } from "./harness.ts";

const SUMMARY_START = "\nSummary:\n";
const SUMMARY_END = "\n\nIf you need specific details from before compaction";

const DELEGATE_KEYS = { prompt: "task", description: "title", run_in_background: "background" };

export const NYTE_TOOLS = new Map<
  string,
  readonly [name: string, keys?: Readonly<Record<string, string>>]
>([
  ["Bash", ["shell", { run_in_background: "background" }]],
  ["Read", ["read", { file_path: "path" }]],
  [
    "Edit",
    ["edit", { file_path: "path", old_string: "old", new_string: "new", replace_all: "all" }],
  ],
  ["MultiEdit", ["edit", { file_path: "path" }]],
  ["Write", ["edit", { file_path: "path", content: "new" }]],
  ["NotebookEdit", ["edit", { notebook_path: "path", new_source: "new" }]],
  ["Grep", ["search"]],
  ["Glob", ["find_files"]],
  ["LS", ["list"]],
  ["Task", ["delegate", DELEGATE_KEYS]],
  ["Agent", ["delegate", DELEGATE_KEYS]],
  ["WebFetch", ["web_fetch"]],
  ["WebSearch", ["web_search"]],
]);

export function nyteCall(name: string, input: Json | undefined): { name: string; input?: Json } {
  if (name === "TodoWrite") {
    return {
      name: "update_plan",
      input: input && {
        plan: records(input["todos"]).map((todo) => ({
          step: todo["content"],
          status: todo["status"],
        })),
      },
    };
  }
  if (name === "Workflow") {
    return {
      name: "delegate",
      input: input && {
        title: nonEmpty(input["title"]) ?? nonEmpty(input["name"]) ?? "Workflow",
        background: true,
      },
    };
  }
  const [nyte, keys = {}] = NYTE_TOOLS.get(name) ?? [name];

  return {
    name: nyte,
    input:
      input &&
      Object.fromEntries(Object.entries(input).map(([key, value]) => [keys[key] ?? key, value])),
  };
}

export function writeSubagentMessage(
  writer: AgentWriter,
  sent: Json,
  readResult: (call: string) => Pick<AgentToolResult, "edits" | "child">,
): void {
  for (const block of records(record(sent["message"])?.["content"])) {
    const id = nonEmpty(block["id"] ?? block["tool_use_id"]);

    if (sent["type"] === "user") {
      if (block["type"] !== "tool_result" || id === undefined) continue;
      writer.toolResult(id, {
        ...readResult(id),
        text: extractContentText(block["content"]),
        outcome: block["is_error"] === true ? "error" : "ok",
      });
    } else if (block["type"] === "text") {
      writer.text(str(block["text"]) ?? "");
    } else if (block["type"] === "thinking") {
      writer.thinking(str(block["thinking"]) ?? "");
    } else if (block["type"] === "tool_use" && id !== undefined) {
      writer.tool({
        id,
        ...nyteCall(nonEmpty(block["name"]) ?? "tool", record(block["input"]) ?? {}),
      });
    }
  }
}

/** The summary Claude Code goes on from, without what it says around it to itself. */
export function readCompactSummary(sent: Json): string | undefined {
  if (sent["isSynthetic"] !== true) return undefined;
  const text = extractContentText(record(sent["message"])?.["content"]);
  const start = text.indexOf(SUMMARY_START);
  const end = text.lastIndexOf(SUMMARY_END);

  return text.slice(start < 0 ? 0 : start + SUMMARY_START.length, end < 0 ? undefined : end).trim();
}
