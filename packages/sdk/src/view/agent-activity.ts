import type { ChatsActivity, ChatsRow } from "../server/client.ts";
import { condensedCommand, placeName, toolVerbs } from "./tool-words.ts";
import { toolClass } from "./step-parts.ts";
import type { ToolClass } from "./step-parts.ts";

function activityDetail(
  called: ToolClass,
  cwd: string | undefined,
  rows: readonly Pick<ChatsRow, "id" | "title">[],
): string | undefined {
  switch (called.kind) {
    case "read":
    case "list":
    case "edit":
      return placeName(called.path, cwd);
    case "shell":
      return condensedCommand(called.command, cwd);
    case "search":
      return called.path === undefined
        ? called.query
        : `${called.query} in ${placeName(called.path, cwd)}`;
    case "delegate":
      return called.title ?? rows.find((row) => row.id === called.child)?.title ?? "subagent";
    case "script":
    case "pending":
      return undefined;
    case "mcp":
      return `${called.title} in ${called.server}`;
    case "custom":
      return called.verbs === undefined ? called.name : called.detail;
    default: {
      const _exhaustive: never = called;

      return _exhaustive;
    }
  }
}

export function agentActivity(
  activity: ChatsActivity | undefined,
  cwd: string | undefined,
  rows: readonly Pick<ChatsRow, "id" | "title">[],
): string | undefined {
  switch (activity?.kind) {
    case "tool": {
      const called = toolClass(activity);
      const verb = toolVerbs(called).running;
      const detail = activityDetail(called, cwd, rows);

      return detail === undefined ? verb : `${verb} ${detail}`;
    }
    case "thinking":
      return "Thinking";
    case "writing":
      return "Writing a response";
    case undefined:
      return undefined;
  }
}
