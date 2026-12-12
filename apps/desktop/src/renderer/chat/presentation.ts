import type { Failure, Message, ToolClass, ToolPartState } from "./step-messages.ts";

export type ToolMessage = Extract<Message, { readonly partKind: "tool" }>;

export type TextMessage = Message & { readonly partKind: "text" };

export type ThinkingMessage = Message & { readonly partKind: "thinking" };

export function showsTool(message: Message): message is ToolMessage {
  return message.partKind === "tool";
}

export function showsText(message: Message): message is TextMessage {
  return message.partKind === "text";
}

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

export type ToolTone = "running" | "attention" | "success" | "failure" | "stopped";

export type ToolWord = "Needs input" | "Failed" | "Blocked" | "Stopped" | "Interrupted";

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

export interface CustomTool {
  readonly verbs: ToolVerbs;
  readonly name?: string;
  readonly server?: string;
  readonly detail?: string;
}

const NAMED_TOOLS = new Map<string, CustomTool>([
  ["codemode", { verbs: { running: "Running script", past: "Ran script" } }],
  ["tool_search", { verbs: { running: "Exploring", past: "Explored" }, detail: "available tools" }],
  ["websearch", { verbs: { running: "Searching web", past: "Searched web" } }],
  ["web_search", { verbs: { running: "Searching web", past: "Searched web" } }],
  ["webfetch", { verbs: { running: "Fetching page", past: "Fetched page" } }],
  ["web_fetch", { verbs: { running: "Fetching page", past: "Fetched page" } }],
  ["rename_chat", { verbs: { running: "Renaming chat", past: "Renamed chat" } }],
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
]);

const MCP_LABEL = /^(?<server>[^:\s]+): (?<name>\S+)$/u;

const MCP_NAME = /^mcp__(?<server>.+?)__(?<name>.+)$/u;

/**
 * Reads a custom tool's label: a built-in's own words, an MCP tool's name and
 * server, a phrase used as its own verb, or a bare name that "Ran".
 *
 * @category presentation
 */
export function customTool(label: string): CustomTool {
  const named = NAMED_TOOLS.get(label);

  if (named !== undefined) return named;
  const mcp = (MCP_LABEL.exec(label) ?? MCP_NAME.exec(label))?.groups;

  if (mcp?.server !== undefined && mcp.name !== undefined) {
    return { verbs: RAN, name: mcp.name, server: mcp.server };
  }

  if (/\s/u.test(label)) return { verbs: { running: label, past: label } };

  return { verbs: RAN, name: label };
}

/**
 * An MCP call's server and tool title, or null when the tool isn't an MCP tool. The host names
 * MCP tools `mcp__<server>__<tool>` and labels them `<server>: <title or tool>`.
 *
 * @category presentation
 */
export function readMcpCall(
  name: string,
  label: string,
): { readonly server: string; readonly title: string } | null {
  const named = MCP_NAME.exec(name)?.groups;

  if (named?.server === undefined || named.name === undefined) return null;
  const at = label.indexOf(": ");

  return at > 0
    ? { server: label.slice(0, at), title: label.slice(at + 2) }
    : { server: named.server, title: named.name };
}

function customDetail(custom: CustomTool): string | undefined {
  if (custom.name === undefined) return custom.detail;

  return custom.server === undefined ? custom.name : `${custom.name} in ${custom.server}`;
}

export function toolVerbs(toolClass: ToolClass): ToolVerbs {
  switch (toolClass.kind) {
    case "read":
    case "list":
    case "edit":
    case "shell":
      return CLASS_VERBS[toolClass.kind];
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

export function toolSubject(toolClass: ToolClass): string | undefined {
  switch (toolClass.kind) {
    case "read":
    case "list":
    case "edit":
      return toolClass.path;
    case "shell":
      return toolClass.command;
    case "delegate":
      return delegateSubject(toolClass);
    case "custom":
      return customDetail(customTool(toolClass.label));
    default: {
      const _exhaustive: never = toolClass;

      return _exhaustive;
    }
  }
}

/**
 * One line naming a call: the tense's verb before the subject, or the subject
 * and its noun when no verb is true. A custom tool without a name reads as its label.
 *
 * @category presentation
 */
export function toolTitle(
  toolClass: ToolClass,
  tense: ToolTense,
  subject = toolSubject(toolClass),
): string {
  if (tense !== "none") {
    const verb = toolVerbs(toolClass)[tense];

    return subject === undefined ? verb : `${verb} ${subject}`;
  }

  if (toolClass.kind === "custom" && customTool(toolClass.label).name === undefined) {
    return toolClass.label;
  }

  return [subject, toolNoun(toolClass)].filter((word) => word !== undefined).join(" ");
}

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

/**
 * A command on one line, without a leading `cd` into the working directory.
 *
 * @category presentation
 */
export function condensedCommand(command: string, cwd: string | undefined): string {
  const compact = command.replaceAll(/\s+/gu, " ").trim();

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
export function formatDuration(ms: number): string {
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

/**
 * A subject short enough for a narrow line, with the full one as `title`
 * when they differ.
 *
 * @category presentation
 */
export interface ToolDetail {
  readonly text: string;
  readonly title?: string;
}

export function toolDetail(toolClass: ToolClass, cwd: string | undefined): ToolDetail | undefined {
  switch (toolClass.kind) {
    case "edit": {
      const title = tidyPath(toolClass.path, cwd);

      return { text: basename(title), title };
    }

    case "read":
    case "list":
      return { text: placeName(toolClass.path, cwd), title: tidyPath(toolClass.path, cwd) };
    case "shell":
      return { text: condensedCommand(toolClass.command, cwd) };
    case "delegate":
      return { text: delegateSubject(toolClass) };
    case "custom": {
      const detail = customDetail(customTool(toolClass.label));

      return detail === undefined ? undefined : { text: detail };
    }

    default: {
      const _exhaustive: never = toolClass;

      return _exhaustive;
    }
  }
}

export type Recovery = "compact" | "sign-in" | "switch-model";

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

export function failureNotice(failure: Failure): FailureNotice {
  switch (failure.class) {
    case "aborted":
      return { text: "Run stopped.", tone: "neutral", recovery: undefined };
    case "rate_limit":
      return danger("Rate limit reached. Try again shortly.");
    case "context_window":
      return danger("This chat no longer fits the model's context window.", "compact");
    case "quota":
      return danger("Provider quota reached.", "switch-model");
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
