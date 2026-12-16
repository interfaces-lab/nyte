import { formatResetsIn } from "./resets.ts";
import type { Failure, Message, ToolClass, ToolPartState } from "./work-to-messages.ts";

/** A {@linkcode Message} that is a tool call. */
export type ToolMessage = Extract<Message, { readonly partKind: "tool" }>;

/** A {@linkcode Message} that is reply text. */
export type TextMessage = Message & { readonly partKind: "text" };

/** A {@linkcode Message} that is a thought. */
export type ThinkingMessage = Message & { readonly partKind: "thinking" };

/** Whether the message is a tool call. */
export function showsTool(message: Message): message is ToolMessage {
  return message.partKind === "tool";
}

/** Whether the message is reply text. */
export function showsText(message: Message): message is TextMessage {
  return message.partKind === "text";
}

/** Whether the message is a thought. */
export function showsThinking(message: Message): message is ThinkingMessage {
  return message.partKind === "thinking";
}

/**
 * The tense a tool line speaks in: running, done, or none when the call did
 * not finish and no verb would be true.
 *
 * @category presentation
 */
export type ToolTense = "running" | "past" | "none";

/** The colour a tool line's status takes. */
export type ToolTone = "running" | "attention" | "success" | "failure" | "stopped";

/** The word a tool line shows when the call didn't simply finish. */
export type ToolWord = "Needs input" | "Failed" | "Blocked" | "Stopped" | "Interrupted";

/** How a tool call's line reads; see {@linkcode toolStatus}. */
export interface ToolStatus {
  readonly tense: ToolTense;
  readonly tone: ToolTone;
  readonly word: ToolWord | undefined;
}

const RUNNING: ToolStatus = { tense: "running", tone: "running", word: undefined };

/**
 * A settled call reads its outcome. An open call whose run failed was cut off,
 * not failed by the tool: the user's stop reads "Stopped", anything else
 * "Interrupted", and the turn's failure notice says why.
 *
 * @category presentation
 */
export function toolStatus(message: Pick<ToolMessage, "state" | "status">): ToolStatus {
  const { state, status } = message;

  if (state.phase !== "settled") {
    if (status.kind === "failed") {
      return status.failure.class === "aborted"
        ? { tense: "none", tone: "stopped", word: "Stopped" }
        : { tense: "none", tone: "stopped", word: "Interrupted" };
    }

    return RUNNING;
  }

  switch (state.outcome.kind) {
    case "ok":
      return { tense: "past", tone: "success", word: undefined };
    case "failed":
      return { tense: "none", tone: "failure", word: "Failed" };
    case "rejected":
      return { tense: "none", tone: "failure", word: "Blocked" };
    case "stopped":
      return { tense: "none", tone: "stopped", word: "Stopped" };
    case "interrupted":
      return { tense: "none", tone: "stopped", word: "Interrupted" };
    default: {
      const _exhaustive: never = state.outcome;

      return _exhaustive;
    }
  }
}

/** A settled call's output as text: its text content, or why it failed. */
export function toolOutput(state: ToolPartState): string {
  if (state.phase !== "settled") return "";

  switch (state.outcome.kind) {
    case "ok":
      return state.outcome.content
        .flatMap((content) =>
          content.kind === "text" && content.text !== "" ? [content.text] : [],
        )
        .join("\n");
    case "failed":
      return state.outcome.message;
    case "rejected":
      return state.outcome.reason;
    case "stopped":
    case "interrupted":
      return "";
    default: {
      const _exhaustive: never = state.outcome;

      return _exhaustive;
    }
  }
}

/** A tool's verb while it runs and once it ran. */
export type ToolVerbs = Readonly<Record<Exclude<ToolTense, "none">, string>>;

type DelegateClass = Extract<ToolClass, { readonly kind: "delegate" }>;

type DelegateRole = DelegateClass["role"];

const RAN: ToolVerbs = { running: "Running", past: "Ran" };

const CLASS_VERBS = {
  read: { running: "Reading", past: "Read" },
  list: { running: "Listing", past: "Listed" },
  edit: { running: "Editing", past: "Edited" },
  shell: RAN,
} as const satisfies Readonly<Record<"read" | "list" | "edit" | "shell", ToolVerbs>>;

const SEARCH_VERBS = {
  text: { running: "Searching", past: "Searched" },
  files: { running: "Finding files", past: "Found files" },
} as const satisfies Readonly<Record<"text" | "files", ToolVerbs>>;

const DELEGATE_VERBS = {
  task: { running: "Delegating", past: "Delegated" },
  create: { running: "Creating", past: "Created" },
  send: { running: "Messaging", past: "Messaged" },
  await: { running: "Waiting on", past: "Waited on" },
  read: { running: "Reading transcript", past: "Read transcript" },
  stop: { running: "Stopping", past: "Stopped" },
} as const satisfies Readonly<Record<DelegateRole, ToolVerbs>>;

const DELEGATE_NOUNS = {
  task: "agent",
  create: "agent",
  send: "message",
  await: "wait",
  read: "transcript",
  stop: "stop",
} as const satisfies Readonly<Record<DelegateRole, string>>;

/** A tool outside the built-in classes, as its line names it. */
export interface CustomTool {
  readonly verbs: ToolVerbs;
  readonly name?: string;
  readonly server?: string;
  readonly detail?: string;
  /** The input key naming what a call of the tool acted on, which its line reads after the verb. */
  readonly subject?: string;
}

const NAMED_TOOLS = new Map<string, CustomTool>([
  ["codemode", { verbs: { running: "Running script", past: "Ran script" } }],
  ["tool_search", { verbs: { running: "Exploring", past: "Explored" }, detail: "available tools" }],
  ["websearch", { verbs: { running: "Searching web", past: "Searched web" } }],
  ["web_search", { verbs: { running: "Searching web", past: "Searched web" } }],
  ["webfetch", { verbs: { running: "Fetching page", past: "Fetched page" } }],
  ["web_fetch", { verbs: { running: "Fetching page", past: "Fetched page" } }],
  ["rename_chat", { verbs: { running: "Renaming chat", past: "Renamed chat" } }],
  ["thread_start", { verbs: { running: "Starting chat", past: "Started chat" } }],
  ["thread_list", { verbs: { running: "Listing chats", past: "Listed chats" } }],
  ["job", { verbs: { running: "Checking job", past: "Checked job" } }],
  ["browser_open", { verbs: { running: "Opening page", past: "Opened page" } }],
  ["browser_click", { verbs: { running: "Clicking", past: "Clicked" } }],
  ["browser_type", { verbs: { running: "Typing", past: "Typed" } }],
  ["browser_press", { verbs: { running: "Pressing key", past: "Pressed key" } }],
  ["browser_scroll", { verbs: { running: "Scrolling", past: "Scrolled" } }],
  ["browser_wait", { verbs: { running: "Waiting", past: "Waited" } }],
  ["browser_snapshot", { verbs: { running: "Taking snapshot", past: "Took snapshot" } }],
  [
    "browser_console",
    { verbs: { running: "Checking console logs", past: "Checked console logs" } },
  ],
  ["browser_evaluate", { verbs: { running: "Executing JS", past: "Executed JS" } }],
  ["browser_capture", { verbs: { running: "Taking screenshot", past: "Took screenshot" } }],
  ["update_plan", { verbs: { running: "Updating plan", past: "Updated plan" } }],
  ["ExitPlanMode", { verbs: { running: "Proposing plan", past: "Proposed plan" } }],
  ["Skill", { verbs: { running: "Using skill", past: "Used skill" }, subject: "skill" }],
  ["AskUserQuestion", { verbs: { running: "Asking", past: "Asked" } }],
]);

/** The words a tool has of its own, by its name; `undefined` for a tool that has none. */
export function namedTool(name: string): CustomTool | undefined {
  return NAMED_TOOLS.get(name);
}

const MCP_LABEL = /^(?<server>[^:\s]+): (?<name>.+)$/u;

const MCP_NAME = /^mcp__(?<server>.+?)__(?<name>.+)$/u;

/**
 * Reads a custom tool's label: a built-in's own words, an MCP tool's name and
 * server, a phrase used as its own verb, or a bare name that "Ran".
 *
 * @category presentation
 */
export function customTool(label: string): CustomTool {
  const named = namedTool(label);

  if (named !== undefined) return named;
  const mcp = (MCP_LABEL.exec(label) ?? MCP_NAME.exec(label))?.groups;

  if (mcp?.server !== undefined && mcp.name !== undefined) {
    return { verbs: RAN, name: mcp.name, server: mcp.server };
  }

  if (/\s/u.test(label)) return { verbs: { running: label, past: label } };

  return { verbs: RAN, name: label };
}

/**
 * An MCP call's server and tool title, or null when the tool isn't an MCP tool. The server names
 * MCP tools `mcp__<server>__<tool>`, which the transcript labels `<server>: <title>`; older chats
 * name them `mcp_<server>_<tool>`.
 *
 * @category presentation
 */
export function readMcpCall(
  name: string,
  label: string,
): { readonly server: string; readonly title: string } | null {
  const at = label.indexOf(": ");

  if (name.startsWith("mcp_") && !name.startsWith("mcp__") && at > 0) {
    return { server: label.slice(0, at), title: label.slice(at + 2) };
  }

  const named = MCP_NAME.exec(name)?.groups;

  if (named?.server === undefined || named.name === undefined) return null;

  return at > 0
    ? { server: label.slice(0, at), title: label.slice(at + 2) }
    : { server: named.server, title: named.name };
}

/** The verbs a tool line uses for its class. */
export function toolVerbs(toolClass: ToolClass): ToolVerbs {
  switch (toolClass.kind) {
    case "read":
    case "list":
    case "edit":
    case "shell":
      return CLASS_VERBS[toolClass.kind];
    case "search":
      return SEARCH_VERBS[toolClass.files ? "files" : "text"];
    case "delegate":
      return DELEGATE_VERBS[toolClass.role];
    case "custom":
      return customTool(toolClass.label).verbs;
    default: {
      const _exhaustive: never = toolClass;

      return _exhaustive;
    }
  }
}

/**
 * What a verbless line adds after its subject so the tool stays named: a path
 * alone does not say read from edit. A command or a custom tool needs nothing.
 *
 * @category presentation
 */
export function toolNoun(toolClass: ToolClass): string | undefined {
  switch (toolClass.kind) {
    case "read":
    case "list":
    case "edit":
    case "search":
      return toolClass.kind;
    case "delegate":
      return DELEGATE_NOUNS[toolClass.role];
    case "shell":
    case "custom":
      return undefined;
    default: {
      const _exhaustive: never = toolClass;

      return _exhaustive;
    }
  }
}

/**
 * The agent a delegate call names, "subagent" when the call gave no title.
 *
 * @category presentation
 */
export function delegateSubject(toolClass: DelegateClass): string {
  return toolClass.title ?? "subagent";
}

/** A path relative to `cwd` when it is inside it. */
export function tidyPath(path: string, cwd: string | undefined): string {
  if (cwd !== undefined && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);

  return path;
}

function basename(path: string): string {
  return path.split(/[\\/]/u).at(-1) ?? path;
}

/**
 * The last segment of a path; the working directory reads as its own name.
 *
 * @category presentation
 */
export function placeName(path: string, cwd: string | undefined): string {
  const tidy = tidyPath(path, cwd);

  if (tidy === "." || tidy === "./" || tidy === cwd) return basename(cwd ?? tidy) || tidy;

  return basename(tidy.replace(/[\\/]+$/u, "")) || tidy;
}

const SHELL_WRAPPER = /^(?:\S*\/)?(?:sh|bash|zsh|dash)\s+-(?:c|lc|lic)\s+/u;

const SINGLE_QUOTED = /^'(?<script>(?:[^']|'\\'')*)'$/u;

const DOUBLE_QUOTED = /^"(?<script>(?:[^"\\]|\\.)*)"$/su;

function shellScript(command: string): string {
  const wrapper = SHELL_WRAPPER.exec(command);

  if (wrapper === null) return command;
  const quoted = command.slice(wrapper[0].length);
  const single = SINGLE_QUOTED.exec(quoted)?.groups?.script;

  if (single !== undefined) return single.replaceAll(String.raw`'\''`, "'");
  const double = DOUBLE_QUOTED.exec(quoted)?.groups?.script;

  return double === undefined ? command : double.replaceAll(/\\([$`"\\\n])/gu, "$1");
}

/**
 * A command on one line, without a leading `cd` into the working directory or a shell wrapper
 * around all of it: `/bin/zsh -lc 'pnpm test'` reads as `pnpm test`. The wrapper is `sh`, `bash`,
 * `zsh` or `dash`, by name or path, with `-c`, `-lc` or `-lic` and one quoted script, whose `'\''`
 * or escapes are unquoted; any other command stays as it is.
 *
 * @category presentation
 */
export function condensedCommand(command: string, cwd: string | undefined): string {
  const compact = shellScript(command.trim()).replaceAll(/\s+/gu, " ").trim();

  if (cwd === undefined) return compact;

  const prefix = [cwd, `"${cwd}"`, `'${cwd}'`]
    .flatMap((dir) => [`cd ${dir} && `, `cd ${dir}; `])
    .find((candidate) => compact.startsWith(candidate));

  return prefix === undefined ? compact : compact.slice(prefix.length);
}

/**
 * An elapsed time as a tool or turn shows it: 4.2s, 42s, 5m 3s, 1h 12m. A
 * negative span reads as zero.
 *
 * @category presentation
 */
export function formatStepDuration(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;

  if (seconds < 10) return `${seconds.toFixed(1)}s`;

  if (seconds < 60) return `${String(Math.floor(seconds))}s`;
  const minutes = Math.floor(seconds / 60);

  if (minutes < 60) return `${String(minutes)}m ${String(Math.floor(seconds % 60))}s`;

  return `${String(Math.floor(minutes / 60))}h ${String(minutes % 60)}m`;
}

/**
 * A span in whole seconds, as a settled turn's thinking or a retry countdown
 * shows it: 42s, 5m, 5m 3s, 1h, 1h 12m. A negative span reads as zero.
 *
 * @category presentation
 */
export function formatWholeDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);

  if (hours > 0) {
    return minutes % 60 === 0 ? `${String(hours)}h` : `${String(hours)}h ${String(minutes % 60)}m`;
  }

  if (minutes > 0) {
    return seconds % 60 === 0
      ? `${String(minutes)}m`
      : `${String(minutes)}m ${String(seconds % 60)}s`;
  }

  return `${String(seconds)}s`;
}

/** How long a turn worked, as its reply says it: whole seconds, rounded up. */
export function workedFor(ms: number): string {
  return `Worked for ${formatWholeDuration(Math.ceil(ms / 1000) * 1000)}`;
}

/** What a failure notice offers to do about it. */
export type Recovery = "compact" | "sign-in" | "switch-model";

/** What a failed run says; see {@linkcode failureNotice}. */
export interface FailureNotice {
  readonly text: string;
  readonly tone: "neutral" | "danger";
  readonly recovery: Recovery | undefined;
}

const NOTICE_LIMIT = 180;

function oneLine(message: string): string | undefined {
  const compact = message.replaceAll(/\s+/gu, " ").trim();

  if (compact === "") return undefined;

  return compact.length <= NOTICE_LIMIT
    ? compact
    : `${compact.slice(0, NOTICE_LIMIT - 1).trimEnd()}…`;
}

function danger(notice: string, recovery?: Recovery): FailureNotice {
  return { text: notice, tone: "danger", recovery };
}

/** What a run's failure says at `now`, and what the owner can do about it. */
export function failureNotice(failure: Failure, now = Date.now()): FailureNotice {
  switch (failure.class) {
    case "aborted":
      return { text: "Run stopped.", tone: "neutral", recovery: undefined };
    case "rate_limit":
      return danger("Rate limit reached. Try again shortly.");
    case "context_window":
      return danger("This chat no longer fits the model's context window.", "compact");
    case "quota":
      return danger(
        failure.resetsAt !== undefined && failure.resetsAt > now
          ? `Provider quota reached. Resets in ${formatResetsIn(failure.resetsAt, now)}.`
          : "Provider quota reached.",
        "switch-model",
      );
    case "auth":
      return danger("The provider rejected the sign-in.", "sign-in");
    case "overloaded":
      return danger("The model is temporarily unavailable. Try again shortly.");
    case "network":
      return danger("Connection lost. Check your network and try again.");
    case "provider":
    case "runner":
      return danger(oneLine(failure.message) ?? "Request failed.");
    default: {
      const _exhaustive: never = failure.class;

      return _exhaustive;
    }
  }
}

/**
 * The live row's words after `planningMs` without progress. None at first, so a quick gap doesn't
 * flash.
 *
 * @category presentation
 */
export function planningLabel(planningMs: number): string | undefined {
  if (planningMs < PLANNING_DELAY_MS) return undefined;

  return planningMs < SLOW_PLANNING_MS ? PLANNING_LABEL : "Taking longer than expected…";
}

/** What the live row says while the agent plans. */
export const PLANNING_LABEL = "Planning next moves";

/** How long a gap lasts before the live row says it is planning. */
export const PLANNING_DELAY_MS = 200;

/** How long planning lasts before the live row says it is taking longer. */
export const SLOW_PLANNING_MS = 15_000;
