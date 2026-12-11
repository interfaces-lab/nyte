// oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal parity shim for deleted @nyte-ai/plugin/client package.
import { jobTaskState } from "./schema.ts";

export { jobTaskState };

export const text = { kind: "text" } as const;
export const thinking = { kind: "thinking" } as const;
export const tool = { kind: "tool" } as const;
export const branchSummary = { kind: "branch-summary" } as const;
export const compaction = { kind: "compaction" } as const;

export function definePart<T>(definition: T): T {
  return definition;
}

// oxlint-disable-next-line nyte-code/no-is-helper-names -- Matches legacy @nyte-ai/plugin/client export name used by apps/app.
export function isPart(
  message: { readonly kind?: string; readonly partKind?: string } | undefined,
  definition: { readonly kind: string },
): boolean {
  return message?.kind === "part" && message.partKind === definition.kind;
}

export function showsTool(message: { readonly kind?: string; readonly partKind?: string }): boolean {
  return isPart(message, tool);
}

export function showsText(message: { readonly kind?: string; readonly partKind?: string }): boolean {
  return isPart(message, text);
}

export function showsThinking(
  message: { readonly kind?: string; readonly partKind?: string },
): boolean {
  return isPart(message, thinking);
}

export interface RawPart {
  readonly format: "text" | "json";
  readonly body: string;
}

export function readRawPart(message: { readonly state?: unknown }): RawPart {
  const { state } = message;

  if (typeof state === "object" && state !== null && !Array.isArray(state)) {
    const obj = state as Record<string, unknown>;
    const prose = "markdown" in obj ? obj["markdown"] : "text" in obj ? obj["text"] : undefined;

    if (typeof prose === "string") return { format: "text", body: prose };
  }

  return { format: "json", body: state === undefined ? "null" : JSON.stringify(state, null, 2) };
}

export type ToolTense = "running" | "past" | "none";
export type ToolTone = "running" | "attention" | "success" | "failure" | "stopped";
export type ToolWord = "Needs input" | "Failed" | "Blocked" | "Stopped" | "Interrupted";

export interface ToolStatus {
  readonly tense: ToolTense;
  readonly tone: ToolTone;
  readonly word: ToolWord | undefined;
}

const RUNNING: ToolStatus = { tense: "running", tone: "running", word: undefined };

export function toolStatus(message: {
  readonly state: {
    readonly phase: string;
    readonly outcome?: { readonly kind: string };
  };
  readonly status: {
    readonly kind: string;
    readonly failure?: { readonly class: string };
    readonly on?: { readonly kind: string };
  };
}): ToolStatus {
  const { state, status } = message;

  if (state.phase !== "settled") {
    if (status.kind === "failed") {
      return status.failure?.class === "aborted"
        ? { tense: "none", tone: "stopped", word: "Stopped" }
        : { tense: "none", tone: "stopped", word: "Interrupted" };
    }

    if (status.kind === "waiting" && status.on?.kind === "part") {
      return { tense: "running", tone: "attention", word: "Needs input" };
    }

    return RUNNING;
  }

  switch (state.outcome?.kind) {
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
    default:
      return { tense: "past", tone: "success", word: undefined };
  }
}

export function toolOutput(state: {
  readonly phase: string;
  readonly outcome?: {
    readonly kind: string;
    readonly content?: readonly { readonly kind: string; readonly text?: string }[];
    readonly message?: string;
    readonly reason?: string;
  };
}): string {
  if (state.phase !== "settled" || state.outcome === undefined) return "";

  switch (state.outcome.kind) {
    case "ok":
      return (state.outcome.content ?? [])
        .flatMap((item) =>
          item.kind === "text" && typeof item.text === "string" && item.text !== ""
            ? [item.text]
            : [],
        )
        .join("\n");
    case "failed":
      return state.outcome.message ?? "";
    case "rejected":
      return state.outcome.reason ?? "";
    default:
      return "";
  }
}

export type TaskState = "waiting" | "retrying" | "working" | "background" | "failed" | "done";

const TASK_LABELS: Readonly<Record<TaskState, string>> = {
  waiting: "Needs attention",
  retrying: "Retrying",
  working: "Working",
  background: "Working in the background",
  failed: "Failed",
  done: "Done",
};

export function taskLabel(state: TaskState): string {
  return TASK_LABELS[state];
}

const CALL_STATES: Readonly<Record<ToolTone, TaskState>> = {
  running: "working",
  attention: "waiting",
  failure: "failed",
  success: "done",
  stopped: "done",
};

export function callTaskState(status: ToolStatus): TaskState {
  return CALL_STATES[status.tone];
}

export function taskEnded(state: TaskState): boolean {
  return state === "done" || state === "failed";
}

export function agentGroupSummary(states: readonly TaskState[]): {
  readonly title: string;
  readonly detail: string | undefined;
} {
  const total = states.length;
  const going = states.filter((state) => !taskEnded(state)).length;
  const done = taskLabel("done").toLowerCase();

  if (going > 0) {
    return {
      title: `Running ${String(total)} agents…`,
      detail: going === total ? undefined : `(${String(total - going)} ${done})`,
    };
  }
  const failed = states.filter((state) => state === "failed").length;

  return {
    title: `${String(total)} agents ${done}`,
    detail: failed === 0 ? undefined : `· ${String(failed)} ${taskLabel("failed").toLowerCase()}`,
  };
}

export type RunStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "completed" }
  | { readonly kind: "stopped" }
  | { readonly kind: "failed"; readonly failure: { readonly class: string; readonly message: string; readonly resetsAt?: number } }
  | { readonly kind: "working"; readonly run: string; readonly stopping: boolean }
  | { readonly kind: "retrying"; readonly run: string }
  | { readonly kind: "waiting-for-approval"; readonly run: string };

const IDLE: RunStatus = { kind: "idle" };

export function endedStatus(end: {
  readonly kind: string;
  readonly failure?: { readonly class: string; readonly message: string; readonly resetsAt?: number };
}): RunStatus {
  if (end.kind === "completed") return { kind: "completed" };
  if (end.kind === "stopped") return { kind: "stopped" };
  if (end.kind === "failed" && end.failure !== undefined) {
    return { kind: "failed", failure: end.failure };
  }

  return IDLE;
}

export function runStatus(
  execution:
    | {
        readonly kind: string;
        readonly lastRun?: { readonly end: { readonly kind: string; readonly failure?: { readonly class: string; readonly message: string } } } | null;
        readonly run?: { readonly id: string };
        readonly stopping?: boolean;
        readonly on?: { readonly kind: string };
      }
    | undefined,
): RunStatus {
  switch (execution?.kind) {
    case undefined:
      return IDLE;
    case "idle":
      return execution.lastRun == null ? IDLE : endedStatus(execution.lastRun.end);
    case "live":
      return { kind: "working", run: execution.run?.id ?? "", stopping: execution.stopping ?? false };
    case "waiting":
      return execution.on?.kind === "part"
        ? { kind: "waiting-for-approval", run: execution.run?.id ?? "" }
        : { kind: "working", run: execution.run?.id ?? "", stopping: false };
    case "retrying":
      return { kind: "retrying", run: execution.run?.id ?? "" };
    default:
      return IDLE;
  }
}

export function runMark(status: RunStatus): TaskState {
  switch (status.kind) {
    case "idle":
    case "completed":
    case "stopped":
      return "done";
    case "failed":
      return "failed";
    case "working":
      return "working";
    case "retrying":
      return "retrying";
    case "waiting-for-approval":
      return "waiting";
  }
}

export function rowMark(
  status: RunStatus,
  background: { readonly waiting: number; readonly working: number },
): TaskState {
  if ("run" in status) return runMark(status);
  if (background.waiting > 0) return "waiting";
  if (status.kind === "failed") return "failed";

  return background.working > 0 ? "background" : runMark(status);
}

export function backgroundLabel(background: {
  readonly waiting: number;
  readonly working: number;
}): string | undefined {
  if (background.waiting > 0) return `${taskLabel("waiting")} in the background`;

  return background.working > 0
    ? `${String(background.working)} working in the background`
    : undefined;
}

export const PLANNING_LABEL = "Planning next moves";
export const PLANNING_DELAY_MS = 200;
export const SLOW_PLANNING_MS = 15_000;
export const SUBAGENT_TITLE = "Subagent";

export function planningLabel(planningMs: number): string | undefined {
  if (planningMs < PLANNING_DELAY_MS) return undefined;

  return planningMs < SLOW_PLANNING_MS ? PLANNING_LABEL : "Taking longer than expected…";
}

export function executionMark(execution: Parameters<typeof runStatus>[0]): TaskState {
  return runMark(runStatus(execution));
}

export function mainHead<H extends { readonly name: string }>(session: {
  readonly heads: readonly H[];
}): H | undefined {
  return session.heads.find((head) => head.name === "main") ?? session.heads[0];
}

export function headAttention(session: {
  readonly heads: readonly {
    readonly name: string;
    readonly unread: boolean;
    readonly tip: { readonly kind: string; readonly id?: string };
    readonly execution: Parameters<typeof runStatus>[0];
    readonly background: { readonly waiting: number; readonly working: number };
  }[];
  readonly project?: unknown;
  readonly parent: string | null;
}) {
  const head = mainHead(session);

  if (head === undefined) {
    return {
      mark: "done" as TaskState,
      unreadTip: null,
      settledUnread: false,
      alert: { key: "none", state: undefined },
    };
  }
  const status = runStatus(head.execution);
  const mark =
    head.execution?.kind === "waiting" && head.background.waiting > 0
      ? ("waiting" as TaskState)
      : rowMark(status, head.background);
  const unreadTip =
    head.unread && head.tip.kind === "commit" && head.tip.id !== undefined
      ? { head: head.name, commit: head.tip.id }
      : null;

  return {
    mark,
    unreadTip,
    settledUnread: unreadTip !== null && (status.kind === "completed" || status.kind === "failed"),
    alert: { key: "none", state: undefined },
  };
}

export function sessionMark(session: Parameters<typeof headAttention>[0]): TaskState {
  return headAttention(session).mark;
}

export function groupMark(states: readonly TaskState[]): TaskState {
  if (states.includes("waiting")) return "waiting";
  if (states.some((s) => s === "working" || s === "retrying" || s === "background")) {
    return "working";
  }

  return states.includes("failed") ? "failed" : "done";
}

export function sessionTitle(session: {
  readonly name: string | null;
  readonly parent: string | null;
}): string {
  return session.name ?? (session.parent === null ? "New chat" : SUBAGENT_TITLE);
}

const COMMAND_ARGUMENT = /^[ \t]*\/([a-z0-9][a-z0-9-]*)[ \t]+/u;

export function findCommandArgument(value: string, cursor: number) {
  const found = COMMAND_ARGUMENT.exec(value);
  const command = found?.[1];

  if (found === null || command === undefined || /[\r\n]/u.test(value)) return undefined;
  const start = found[0].length;

  return cursor < start ? undefined : { command, start, query: value.slice(start, cursor) };
}

export interface CompletionTrigger {
  readonly kind: "@" | "/";
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

function tokenEnd(value: string, caret: number, parenthesized: boolean): number {
  const stop = value.slice(caret).search(parenthesized ? /[\s)]/u : /\s/u);

  return stop === -1 ? value.length : caret + stop;
}

export function completionTrigger(
  value: string,
  cursor = value.length,
): CompletionTrigger | undefined {
  const caret = Math.max(0, Math.min(cursor, value.length));
  let start = caret;

  while (start > 0 && (value[start - 1] ?? "").trim() !== "") start -= 1;
  const kind = value[start];

  if (start === caret) return undefined;
  if (kind === "@" || kind === "/") {
    return {
      kind,
      start,
      end: tokenEnd(value, caret, false),
      query: value.slice(start + 1, caret),
    };
  }
  const opener = value.lastIndexOf("(@", caret - 2);
  const query = value.slice(opener + 2, caret);

  if (opener < start || opener + 2 > caret || query.includes(")")) return undefined;

  return { kind: "@", start: opener + 1, end: tokenEnd(value, caret, true), query };
}

export type ToolVerbs = Readonly<Record<Exclude<ToolTense, "none">, string>>;

const RAN: ToolVerbs = { running: "Running", past: "Ran" };

const CLASS_VERBS: Readonly<Record<string, ToolVerbs>> = {
  read: { running: "Reading", past: "Read" },
  list: { running: "Listing", past: "Listed" },
  edit: { running: "Editing", past: "Edited" },
  shell: RAN,
};

const DELEGATE_VERBS: Readonly<Record<string, ToolVerbs>> = {
  task: { running: "Delegating", past: "Delegated" },
  create: { running: "Creating", past: "Created" },
  send: { running: "Messaging", past: "Messaged" },
  await: { running: "Waiting on", past: "Waited on" },
  read: { running: "Reading transcript", past: "Read transcript" },
  stop: { running: "Stopping", past: "Stopped" },
};

const DELEGATE_NOUNS: Readonly<Record<string, string>> = {
  task: "agent",
  create: "agent",
  send: "message",
  await: "wait",
  read: "transcript",
  stop: "stop",
};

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

export function customTool(label: string): CustomTool {
  const named = NAMED_TOOLS.get(label);

  if (named !== undefined) return named;
  const mcp = (MCP_LABEL.exec(label) ?? MCP_NAME.exec(label))?.groups;

  if (mcp?.["server"] !== undefined && mcp["name"] !== undefined) {
    return { verbs: RAN, name: mcp["name"], server: mcp["server"] };
  }
  if (/\s/u.test(label)) return { verbs: { running: label, past: label } };

  return { verbs: RAN, name: label };
}

export function readMcpCall(
  name: string,
  label: string,
): { readonly server: string; readonly title: string } | null {
  const named = MCP_NAME.exec(name)?.groups;

  if (named?.["server"] === undefined || named["name"] === undefined) return null;
  const at = label.indexOf(": ");

  return at > 0
    ? { server: label.slice(0, at), title: label.slice(at + 2) }
    : { server: named["server"], title: named["name"] };
}

function customDetail(custom: CustomTool): string | undefined {
  if (custom.name === undefined) return custom.detail;

  return custom.server === undefined ? custom.name : `${custom.name} in ${custom.server}`;
}

export function toolVerbs(toolClass: {
  readonly kind: string;
  readonly role?: string;
  readonly label?: string;
}): ToolVerbs {
  if (toolClass.kind in CLASS_VERBS) return CLASS_VERBS[toolClass.kind] ?? RAN;
  if (toolClass.kind === "delegate") return DELEGATE_VERBS[toolClass.role ?? "task"] ?? RAN;
  if (toolClass.kind === "custom") return customTool(toolClass.label ?? "").verbs;

  return RAN;
}

export function toolNoun(toolClass: {
  readonly kind: string;
  readonly role?: string;
}): string | undefined {
  if (toolClass.kind === "read" || toolClass.kind === "list" || toolClass.kind === "edit") {
    return toolClass.kind;
  }
  if (toolClass.kind === "delegate") return DELEGATE_NOUNS[toolClass.role ?? "task"];

  return undefined;
}

export function delegateSubject(toolClass: { readonly title?: string }): string {
  return toolClass.title ?? "subagent";
}

export function toolSubject(toolClass: {
  readonly kind: string;
  readonly path?: string;
  readonly command?: string;
  readonly title?: string;
  readonly label?: string;
}): string | undefined {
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
      return customDetail(customTool(toolClass.label ?? ""));
    default:
      return undefined;
  }
}

export function toolTitle(
  toolClass: Parameters<typeof toolSubject>[0] & { readonly role?: string },
  tense: ToolTense,
  subject = toolSubject(toolClass),
): string {
  if (tense !== "none") {
    const verb = toolVerbs(toolClass)[tense];

    return subject === undefined ? verb : `${verb} ${subject}`;
  }
  if (toolClass.kind === "custom" && customTool(toolClass.label ?? "").name === undefined) {
    return toolClass.label ?? "";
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

export function placeName(path: string, cwd: string | undefined): string {
  const tidy = tidyPath(path, cwd);

  if (tidy === "." || tidy === "./" || tidy === cwd) return basename(cwd ?? tidy) || tidy;

  return basename(tidy.replace(/[\\/]+$/u, "")) || tidy;
}

export function condensedCommand(command: string, cwd: string | undefined): string {
  const compact = command.replaceAll(/\s+/gu, " ").trim();

  if (cwd === undefined) return compact;
  const prefix = [cwd, `"${cwd}"`, `'${cwd}'`]
    .flatMap((dir) => [`cd ${dir} && `, `cd ${dir}; `])
    .find((candidate) => compact.startsWith(candidate));

  return prefix === undefined ? compact : compact.slice(prefix.length);
}

export function formatDuration(ms: number): string {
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

export function toolDetail(
  toolClass: {
    readonly kind: string;
    readonly path?: string;
    readonly command?: string;
    readonly title?: string;
    readonly label?: string;
  },
  cwd: string | undefined,
): { readonly text: string; readonly title?: string } | undefined {
  switch (toolClass.kind) {
    case "edit": {
      const title = tidyPath(toolClass.path ?? "", cwd);

      return { text: basename(title), title };
    }
    case "read":
    case "list":
      return {
        text: placeName(toolClass.path ?? "", cwd),
        title: tidyPath(toolClass.path ?? "", cwd),
      };
    case "shell":
      return { text: condensedCommand(toolClass.command ?? "", cwd) };
    case "delegate":
      return { text: delegateSubject(toolClass) };
    case "custom": {
      const detail = customDetail(customTool(toolClass.label ?? ""));

      return detail === undefined ? undefined : { text: detail };
    }
    default:
      return undefined;
  }
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export function formatResetsIn(at: number, now: number): string {
  const left = at - now;

  if (left <= 0) return "now";
  if (left < MINUTE_MS) return "less than a minute";
  const days = Math.floor(left / DAY_MS);
  const hours = Math.floor((left % DAY_MS) / HOUR_MS);
  const minutes = Math.floor((left % HOUR_MS) / MINUTE_MS);

  if (days > 0) return hours === 0 ? `${String(days)}d` : `${String(days)}d ${String(hours)}h`;
  if (hours > 0) {
    return minutes === 0 ? `${String(hours)}h` : `${String(hours)}h ${String(minutes)}m`;
  }

  return `${String(minutes)}m`;
}

export type Recovery = "compact" | "sign-in" | "switch-model";

export interface FailureNotice {
  readonly text: string;
  readonly tone: "neutral" | "danger";
  readonly recovery: Recovery | undefined;
}

export function failureNotice(
  failure: { readonly class: string; readonly message: string; readonly resetsAt?: number },
  now = Date.now(),
): FailureNotice {
  switch (failure.class) {
    case "aborted":
      return { text: "Run stopped.", tone: "neutral", recovery: undefined };
    case "rate_limit":
      return {
        text: "Rate limit reached. Try again shortly.",
        tone: "danger",
        recovery: undefined,
      };
    case "context_window":
      return {
        text: "This chat no longer fits the model's context window.",
        tone: "danger",
        recovery: "compact",
      };
    case "quota":
      return {
        text:
          failure.resetsAt !== undefined && failure.resetsAt > now
            ? `Provider quota reached. Resets in ${formatResetsIn(failure.resetsAt, now)}.`
            : "Provider quota reached.",
        tone: "danger",
        recovery: "switch-model",
      };
    case "auth":
      return {
        text: "The provider rejected the sign-in.",
        tone: "danger",
        recovery: "sign-in",
      };
    case "overloaded":
      return {
        text: "The model is temporarily unavailable. Try again shortly.",
        tone: "danger",
        recovery: undefined,
      };
    case "network":
      return {
        text: "Connection lost. Check your network and try again.",
        tone: "danger",
        recovery: undefined,
      };
    default: {
      const compact = failure.message.replaceAll(/\s+/gu, " ").trim();
      const text =
        compact === ""
          ? "Request failed."
          : compact.length <= 180
            ? compact
            : `${compact.slice(0, 179).trimEnd()}…`;

      return { text, tone: "danger", recovery: undefined };
    }
  }
}

export function showsReport(message: { readonly source?: { readonly kind?: string } }): boolean {
  return message.source?.kind === "child" || message.source?.kind === "job";
}

export function showsAnswer(message: { readonly source?: { readonly kind?: string } }): boolean {
  return message.source?.kind === "answer";
}

export function shownContent(message: {
  readonly source?: { readonly kind?: string; readonly label?: string };
  readonly content: unknown;
}): unknown {
  return message.source?.kind === "action" || message.source?.kind === "answer"
    ? message.source.label
    : message.content;
}

const CITATION_LOCATION =
  /^(?<path>.+?)(?::(?<start>\d+)(?:-(?<end>\d+)|:\d+)?|#L(?<anchorStart>\d+)(?:-L(?<anchorEnd>\d+))?)$/u;

export function parseCitation(raw: string): {
  readonly path: string;
  readonly lines: { readonly start: number; readonly end: number } | null;
} {
  const trimmed = raw.trim().replace(/^\.\//u, "");
  const located = CITATION_LOCATION.exec(trimmed)?.groups;
  const path = located?.["path"] ?? trimmed;
  const start = Number(located?.["start"] ?? located?.["anchorStart"]);

  if (!Number.isSafeInteger(start) || start < 1) return { path, lines: null };
  const end = Number(located?.["end"] ?? located?.["anchorEnd"] ?? start);

  return { path, lines: { start, end: Math.max(start, end) } };
}

export function alertsOnChat(): boolean {
  return true;
}

export function mountClientPlugins() {
  return {
    renderers: [],
    dispose: () => undefined,
  };
}

// oxlint-disable-next-line import/no-default-export -- Legacy plugin entrypoints use default exports.
export default {};
