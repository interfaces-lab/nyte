import type { ApiJSONObject } from "../server/client.ts";
import type { ToolPartState } from "./work-to-messages.ts";

/**
 * NEW GLUE, not a port. A tool call a harness stored under its own name (Claude Code's `Bash`,
 * `Read`, `Grep`, `Task`; Codex's `apply_patch` or a `shell` call whose actions say it only read a
 * file) as the Nyte tool it stands for, so its line and card are the ones Nyte's own call gets;
 * see {@linkcode canonicalTool}.
 */
export interface CanonicalTool {
  readonly name: string;
  /** The call's input, with the `path` or `query` a Codex call keeps elsewhere set on it. */
  readonly input: ApiJSONObject | undefined;
}

/** The tool that searches file contents for a pattern, as Claude Code's `Grep` reads. */
export const SEARCH_TOOL = "search";

/** The tool that finds files by a glob, as Claude Code's `Glob` reads. */
export const FIND_FILES_TOOL = "find_files";

/** The tool that sets the agent's plan, as Codex names it and Claude Code's `TodoWrite` reads. */
export const PLAN_TOOL = "update_plan";

const NYTE_PREFIX = "mcp__nyte__";

const HARNESS_TOOLS = new Map<string, string>([
  ["Bash", "shell"],
  ["Read", "read"],
  ["view_image", "read"],
  ["Edit", "edit"],
  ["MultiEdit", "edit"],
  ["Write", "edit"],
  ["NotebookEdit", "edit"],
  ["Grep", SEARCH_TOOL],
  ["Glob", FIND_FILES_TOOL],
  ["LS", "list"],
  ["Task", "delegate"],
  ["Agent", "delegate"],
  ["WebFetch", "web_fetch"],
  ["WebSearch", "web_search"],
  ["TodoWrite", PLAN_TOOL],
]);

function records(value: unknown): readonly ApiJSONObject[] {
  const items: readonly unknown[] = Array.isArray(value) ? value : [];

  return items.filter(
    (item): item is ApiJSONObject =>
      typeof item === "object" && item !== null && !Array.isArray(item),
  );
}

function text(input: ApiJSONObject | undefined, key: string): string | undefined {
  const value = input?.[key];

  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function codexShell(input: ApiJSONObject): CanonicalTool | undefined {
  const actions = records(input["actions"]);
  const [action] = actions;

  if (action === undefined) return undefined;
  if (actions.every((each) => each["type"] === "read")) {
    const paths = new Set(actions.map((each) => text(each, "path")));

    return paths.size === 1
      ? { name: "read", input: { ...input, path: text(action, "path") } }
      : undefined;
  }
  if (actions.length > 1) return undefined;
  if (action["type"] === "listFiles") {
    return { name: "list", input: { ...input, path: text(action, "path") ?? "." } };
  }
  const query = text(action, "query");

  return action["type"] === "search" && query !== undefined
    ? { name: SEARCH_TOOL, input: { ...input, query, path: text(action, "path") } }
    : undefined;
}

/**
 * Reads a stored call as the Nyte tool it stands for: Claude Code's tools by name (`Bash` as
 * `shell`, `Grep` as {@linkcode SEARCH_TOOL}, `Task` as `delegate`, `TodoWrite` as
 * {@linkcode PLAN_TOOL}…), Codex's `apply_patch` as an `edit` of its first file, and a Codex
 * `shell` call by what its actions say it did: reading one file, listing one folder or one search.
 * Nyte's own tools a harness called through MCP were stored as `mcp__nyte__<tool>` and read as
 * `<tool>`. A `browser` call reads as the tool its action had before the browser's tools were one,
 * such as `browser_open`, without the action in its input; when the server left out an input too
 * long to show, the action is read from its `label`, such as `browser evaluate`. The rest keep
 * their names. Input keys stay the harness's, which `toolClass` reads too.
 */
export function canonicalTool(
  name: string,
  input: ApiJSONObject | undefined,
  label?: string,
): CanonicalTool {
  const known = HARNESS_TOOLS.get(name);

  if (known !== undefined) return { name: known, input };
  if (name === "apply_patch") {
    return {
      name: "edit",
      input: { ...input, path: text(records(input?.["changes"])[0], "path") },
    };
  }
  if (name === "shell" && input !== undefined) return codexShell(input) ?? { name, input };
  const bare = name.startsWith(NYTE_PREFIX) ? name.slice(NYTE_PREFIX.length) : name;
  if (bare !== "browser") return { name: bare, input };
  if (input === undefined) {
    const action = label?.split(" ")[1];
    return { name: action === undefined ? bare : `browser_${action}`, input };
  }
  const { action, ...args } = input;

  return typeof action === "string"
    ? { name: `browser_${action}`, input: args }
    : { name: bare, input };
}

/** A plan step's status in Nyte's words; see {@linkcode planSteps}. */
export type PlanStatus = "pending" | "active" | "done";

/** One step of the plan an {@linkcode PLAN_TOOL} call set. */
export interface PlanStep {
  readonly text: string;
  readonly status: PlanStatus;
}

const PLAN_STATUSES = new Map<unknown, PlanStatus>([
  ["pending", "pending"],
  ["inProgress", "active"],
  ["in_progress", "active"],
  ["completed", "done"],
]);

/**
 * The steps a plan call set, read from Codex's `plan` (`{step, status}`) or Claude Code's
 * `todos` (`{content, status}`). Steps without words or with a status neither harness sends are
 * left out.
 */
export function planSteps(args: ToolPartState["args"]): readonly PlanStep[] {
  const key = Array.isArray(args?.["plan"]) ? "step" : "content";

  return records(args?.["plan"] ?? args?.["todos"]).flatMap((item) => {
    const words = text(item, key);
    const status = PLAN_STATUSES.get(item["status"]);

    return words === undefined || status === undefined ? [] : [{ text: words, status }];
  });
}

/** What a harness tool with no class of its own acted on: a skill's name, the first question. */
export function harnessDetail({ name, input }: CanonicalTool): string | undefined {
  switch (name) {
    case "Skill":
      return text(input, "skill");
    case "AskUserQuestion":
      return text(records(input?.["questions"])[0], "question");
    default:
      return undefined;
  }
}
