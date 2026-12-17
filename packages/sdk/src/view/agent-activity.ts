import type { ChatsActivity, ChatsRow } from "../server/client.ts";
import { condensedCommand, customTool, placeName, toolVerbs } from "./tool-words.ts";
import { toolClass } from "./work-to-messages.ts";
import type { ToolClass } from "./work-to-messages.ts";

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
    case "custom": {
      const custom = customTool(called.label);

      if (custom.name === undefined) return called.detail ?? custom.detail;

      return custom.server === undefined ? custom.name : `${custom.name} in ${custom.server}`;
    }
    default: {
      const _exhaustive: never = called;

      return _exhaustive;
    }
  }
}

/**
 * What a working subagent is doing now, as its card says it: its latest call in the running
 * tense ("Reading transcript.tsx", "Running pnpm test"), "Thinking" or "Writing a response". A
 * call on one of its own agents names that agent from `rows`, as "Waiting on Timer rules".
 */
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
