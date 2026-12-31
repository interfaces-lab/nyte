import { formatResetsIn } from "./resets.ts";
import type { Failure, ToolClass, ToolPart, ToolPhase } from "./step-parts.ts";

export type ToolTense = "running" | "past" | "none";

export type ToolTone = "running" | "attention" | "success" | "failure" | "stopped";

export type ToolWord = "Needs input" | "Failed" | "Stopped" | "Interrupted";

export interface ToolStatus {
  readonly tense: ToolTense;
  readonly tone: ToolTone;
  readonly word: ToolWord | undefined;
}

const TOOL_STATUS = {
  running: { tense: "running", tone: "running", word: undefined },
  ok: { tense: "past", tone: "success", word: undefined },
  failed: { tense: "none", tone: "failure", word: "Failed" },
  stopped: { tense: "none", tone: "stopped", word: "Stopped" },
  interrupted: { tense: "none", tone: "stopped", word: "Interrupted" },
} as const satisfies Record<ToolPhase, ToolStatus>;

export function toolStatus(call: Pick<ToolPart, "phase">): ToolStatus {
  return TOOL_STATUS[call.phase];
}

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

export interface NamedTool {
  readonly verbs: ToolVerbs;
  readonly detail?: string;
  readonly subject?: string;
}

const SCRIPT_VERBS: ToolVerbs = { running: "Running script", past: "Ran script" };

const NAMED_TOOLS = new Map<string, NamedTool>([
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
  ["browser_navigate", { verbs: { running: "Navigating", past: "Navigated" } }],
  ["browser_close", { verbs: { running: "Closing page", past: "Closed page" } }],
  ["browser_pages", { verbs: { running: "Listing pages", past: "Listed pages" } }],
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
  ["browser_dialog", { verbs: { running: "Answering dialog", past: "Answered dialog" } }],
  ["browser_steps", { verbs: { running: "Using page", past: "Used page" } }],
  ["browser_evaluate", { verbs: { running: "Executing JS", past: "Executed JS" } }],
  ["browser_capture", { verbs: { running: "Taking screenshot", past: "Took screenshot" } }],
  ["update_plan", { verbs: { running: "Updating plan", past: "Updated plan" } }],
  ["ExitPlanMode", { verbs: { running: "Proposing plan", past: "Proposed plan" } }],
  ["Skill", { verbs: { running: "Using skill", past: "Used skill" }, subject: "skill" }],
  ["AskUserQuestion", { verbs: { running: "Asking", past: "Asked" } }],
  ["canvas_render", { verbs: { running: "Rendering", past: "Rendered" }, subject: "title" }],
  ["canvas_preview", { verbs: { running: "Previewing canvas", past: "Previewed canvas" } }],
]);

export function namedTool(name: string): NamedTool | undefined {
  return NAMED_TOOLS.get(name);
}

export function toolVerbs(toolClass: ToolClass): ToolVerbs {
  switch (toolClass.kind) {
    case "read":
    case "list":
    case "edit":
    case "shell":
      return CLASS_VERBS[toolClass.kind];
    case "pending":
      return toolClass.tool === "search" ? SEARCH_VERBS.text : CLASS_VERBS[toolClass.tool];
    case "search":
      return SEARCH_VERBS[toolClass.files ? "files" : "text"];
    case "delegate":
      return DELEGATE_VERBS[toolClass.role];
    case "script":
      return SCRIPT_VERBS;
    case "mcp":
      return RAN;
    case "custom":
      return toolClass.verbs ?? RAN;
    default: {
      const _exhaustive: never = toolClass;

      return _exhaustive;
    }
  }
}

export function toolNoun(toolClass: ToolClass): string | undefined {
  switch (toolClass.kind) {
    case "read":
    case "list":
    case "edit":
    case "search":
      return toolClass.kind;
    case "pending":
      return toolClass.tool;
    case "delegate":
      return DELEGATE_NOUNS[toolClass.role];
    case "shell":
    case "script":
    case "mcp":
    case "custom":
      return undefined;
    default: {
      const _exhaustive: never = toolClass;

      return _exhaustive;
    }
  }
}

export function delegateSubject(toolClass: DelegateClass): string {
  return toolClass.title ?? "subagent";
}

export function tidyPath(path: string, cwd: string | undefined): string {
  if (cwd !== undefined && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);

  return path;
}

function basename(path: string): string {
  return path.split(/[\\/]/u).at(-1) ?? path;
}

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

export function condensedCommand(command: string, cwd: string | undefined): string {
  const compact = shellScript(command.trim()).replaceAll(/\s+/gu, " ").trim();

  if (cwd === undefined) return compact;

  const prefix = [cwd, `"${cwd}"`, `'${cwd}'`]
    .flatMap((dir) => [`cd ${dir} && `, `cd ${dir}; `])
    .find((candidate) => compact.startsWith(candidate));

  return prefix === undefined ? compact : compact.slice(prefix.length);
}

export function formatStepDuration(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;

  if (seconds < 10) return `${seconds.toFixed(1)}s`;

  if (seconds < 60) return `${String(Math.floor(seconds))}s`;
  const minutes = Math.floor(seconds / 60);

  if (minutes < 60) return `${String(minutes)}m ${String(Math.floor(seconds % 60))}s`;

  return `${String(Math.floor(minutes / 60))}h ${String(minutes % 60)}m`;
}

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

export function workedFor(ms: number): string {
  return `Worked for ${formatWholeDuration(Math.ceil(ms / 1000) * 1000)}`;
}

export type Recovery = "compact" | "sign-in" | "switch-model" | "new-chat";

export interface FailureNotice {
  readonly text: string;
  /** What the provider or the agent said, when `text` doesn't have it. */
  readonly detail?: string;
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

/** The words an agent fails a run with when the chat doesn't fit the context window even after a summary. */
export const CHAT_STILL_TOO_LONG =
  "The chat doesn't fit in the model's context window, even shortened. Start a new chat to go on.";

const NOT_STARTED = /\bspawn\b|\bE(?:NOENT|ACCES)\b/u;

export function failureNotice(
  failure: Failure,
  now = Date.now(),
  agent = "The agent",
): FailureNotice {
  const said = oneLine(failure.message);

  const danger = (text: string, recovery?: Recovery): FailureNotice => ({
    text,
    ...(said === undefined ? {} : { detail: said }),
    tone: "danger",
    recovery,
  });

  switch (failure.class) {
    case "aborted":
      return { text: "Run stopped.", tone: "neutral", recovery: undefined };
    case "rate_limit":
      return danger("Rate limit reached. Try again shortly.");
    case "context_window":
      return failure.message.startsWith(CHAT_STILL_TOO_LONG)
        ? {
            text: "This chat is too long for the model, even after a summary. Start a new chat to go on.",
            tone: "danger",
            recovery: "new-chat",
          }
        : danger("This chat no longer fits the model's context window.", "compact");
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
    case "runner":
      return danger(
        NOT_STARTED.test(failure.message)
          ? `${agent} couldn't be started. Check that it's installed.`
          : `${agent} stopped with an error.`,
      );
    case "provider":
      return { text: said ?? "Request failed.", tone: "danger", recovery: undefined };
    default: {
      const _exhaustive: never = failure.class;

      return _exhaustive;
    }
  }
}

/** The notice as one line, for places with no room for its detail. */
export function failureLine(notice: FailureNotice): string {
  return notice.detail === undefined ? notice.text : `${notice.text} ${notice.detail}`;
}

export const PLANNING_LABEL = "Planning next moves";
