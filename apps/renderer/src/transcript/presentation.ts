import type {
  ApiJSONObject,
  ChatsEntry,
  ChatsOutcome,
  ChatsPart,
  ChatsRunView,
  ChatsStep,
  IdChat,
  IdEntry,
  StoreRunStatus,
} from "@nyte-ai/sdk/server";
import type { TaskState } from "../components/task-mark.tsx";
import { messageParts, referenceLabel } from "../references/message-references.ts";

export type ToolCallDensity = "compact" | "detailed";

export type ToolTense = "running" | "past" | "none";

export type ToolTone = "running" | "attention" | "success" | "failure" | "stopped";

export type ToolWord = "Needs input" | "Failed" | "Blocked" | "Stopped" | "Interrupted";

export interface ToolStatus {
  readonly tense: ToolTense;
  readonly tone: ToolTone;
  readonly word: ToolWord | undefined;
}

export type ToolVerbs = Readonly<Record<Exclude<ToolTense, "none">, string>>;

export type DelegateRole = "task" | "create" | "send" | "await" | "read" | "stop";

export type ToolClass =
  | { readonly kind: "read"; readonly path: string }
  | { readonly kind: "list"; readonly path: string }
  | { readonly kind: "edit"; readonly path: string }
  | { readonly kind: "shell"; readonly command: string; readonly description?: string }
  | {
      readonly kind: "delegate";
      readonly role: DelegateRole;
      readonly title?: string;
      readonly child?: IdChat;
    }
  | { readonly kind: "custom"; readonly label: string };

export interface CustomTool {
  readonly verbs: ToolVerbs;
  readonly name?: string;
  readonly server?: string;
  readonly detail?: string;
}

export type BrowserStep =
  | { readonly tool: "browser_open"; readonly args: { readonly url: string } }
  | { readonly tool: "browser_snapshot"; readonly args: { readonly ref?: string } }
  | {
      readonly tool: "browser_click";
      readonly args: {
        readonly ref: string;
        readonly button?: "left" | "right" | "middle";
        readonly double?: boolean;
      };
    }
  | {
      readonly tool: "browser_type";
      readonly args: {
        readonly ref: string;
        readonly text: string;
        readonly clear?: boolean;
        readonly submit?: boolean;
      };
    }
  | {
      readonly tool: "browser_press";
      readonly args: { readonly key: string; readonly ref?: string };
    }
  | {
      readonly tool: "browser_scroll";
      readonly args: {
        readonly direction: "up" | "down" | "top" | "bottom";
        readonly ref?: string;
        readonly pages?: number;
      };
    }
  | {
      readonly tool: "browser_wait";
      readonly args: {
        readonly for: "loaded" | "text" | "delay";
        readonly text?: string;
        readonly gone?: boolean;
        readonly ms?: number;
      };
    }
  | {
      readonly tool: "browser_console";
      readonly args: { readonly limit?: number; readonly clear?: boolean };
    }
  | { readonly tool: "browser_capture"; readonly args: Record<string, never> }
  | {
      readonly tool: "browser_evaluate";
      readonly args: { readonly expression: string; readonly ref?: string };
    };

export const QUESTION_TOOL = "question";
export const SECRET_TOOL = "secret";
export const SECRET_TOOLS = new Set(["secret", "request_secret"]);
export const CODEMODE_TOOL = "codemode";
export const WEB_SEARCH_TOOLS = new Set(["web_search", "websearch"]);
export const WEB_FETCH_TOOLS = new Set(["web_fetch", "webfetch"]);

export const PLANNING_LABEL = "Planning next moves";
export const PLANNING_DELAY_MS = 200;
export const SLOW_PLANNING_MS = 15_000;

export const CHANGES_VISIBLE_FILES = 5;

export function filesChangedLabel(count: number): string {
  return count === 1 ? "1 File Changed" : `${String(count)} Files Changed`;
}

export function planningLabel(planningMs: number): string | undefined {
  if (planningMs < PLANNING_DELAY_MS) return undefined;

  return planningMs < SLOW_PLANNING_MS ? PLANNING_LABEL : "Taking longer than expected…";
}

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
  }
}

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
  }
}

export function basename(path: string): string {
  return path.split(/[\\/]/u).at(-1) ?? path;
}

export function tidyPath(path: string, cwd: string | undefined): string {
  if (cwd !== undefined && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);

  return path;
}

export function placeName(path: string, cwd: string | undefined): string {
  const tidy = tidyPath(path, cwd);

  if (tidy === "." || tidy === "./" || tidy === cwd) return basename(cwd ?? tidy) || tidy;

  return basename(tidy.replace(/[\\/]+$/u, "")) || tidy;
}

export function fileUrl(path: string, cwd: string | undefined): string | undefined {
  const absolute = path.startsWith("/") ? path : cwd === undefined ? undefined : `${cwd}/${path}`;

  if (absolute === undefined) return undefined;
  const url = new URL("file:///");
  url.pathname = absolute;

  return url.href;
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

export function workedFor(ms: number): string {
  return `Worked for ${formatWholeDuration(Math.ceil(ms / 1000) * 1000)}`;
}

export function replyAge(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (minutes < 1) return "Just now";
  if (hours < 1) return `${String(minutes)}m ago`;
  if (days < 1) return `${String(hours)}h ago`;
  if (days < 30) return `${String(days)}d ago`;

  return days < 365
    ? `${String(Math.floor(days / 30))}mo ago`
    : `${String(Math.floor(days / 365))}y ago`;
}

export function userDisplayText(source: string): string {
  return messageParts(source.replaceAll(/\n{3,}/gu, "\n\n"), { complete: true })
    .map((part) => (part.kind === "text" ? part.text : referenceLabel(part.reference)))
    .join("");
}

const CALL_STATES = {
  running: "working",
  attention: "waiting",
  failure: "failed",
  success: "done",
  stopped: "done",
} as const satisfies Readonly<Record<ToolTone, TaskState>>;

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

  if (going > 0) {
    return {
      title: `Running ${String(total)} agents…`,
      detail: going === total ? undefined : `(${String(total - going)} done)`,
    };
  }

  const failed = states.filter((state) => state === "failed").length;

  return {
    title: `${String(total)} agents done`,
    detail: failed === 0 ? undefined : `· ${String(failed)} failed`,
  };
}

export function stepToolStatus(
  outcome: ChatsOutcome | undefined,
  runStatus?: StoreRunStatus,
): ToolStatus {
  switch (outcome) {
    case "ok":
      return { tense: "past", tone: "success", word: undefined };
    case "error":
      return { tense: "none", tone: "failure", word: "Failed" };
    case "stopped":
      return { tense: "none", tone: "stopped", word: "Stopped" };
    case "unknown":
      return { tense: "none", tone: "stopped", word: "Interrupted" };
    case undefined:
      if (runStatus === "stopped") return { tense: "none", tone: "stopped", word: "Stopped" };
      if (runStatus === "failed") return { tense: "none", tone: "stopped", word: "Interrupted" };

      return { tense: "running", tone: "running", word: undefined };
  }
}

export function strField(input: ApiJSONObject | undefined, key: string): string | undefined {
  const value = input?.[key];

  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function boolField(input: ApiJSONObject | undefined, key: string): boolean | undefined {
  const value = input?.[key];

  return typeof value === "boolean" ? value : undefined;
}

export function numField(input: ApiJSONObject | undefined, key: string): number | undefined {
  const value = input?.[key];

  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function jsonObject(value: unknown): value is ApiJSONObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripNamePrefix(label: string | undefined, name: string | undefined): string {
  const text = label?.trim() ?? "";

  if (text === "") return "";
  if (name !== undefined && text.startsWith(`${name} `)) return text.slice(name.length + 1).trim();
  if (name !== undefined && text.startsWith(`${name}: `)) return text.slice(name.length + 2).trim();

  return text;
}

function delegateRoleFromName(name: string | undefined): DelegateRole {
  const lower = (name ?? "").toLowerCase();

  if (lower.includes("await") || lower.includes("wait")) return "await";
  if (lower.includes("create")) return "create";
  if (lower.includes("send") || lower.includes("message")) return "send";
  if (lower.includes("read") || lower.includes("transcript")) return "read";
  if (lower.includes("stop") || lower.includes("cancel")) return "stop";

  return "task";
}

export function stepCallId(step: ChatsStep): string | undefined {
  return step.key.startsWith("call:") ? step.key.slice(5) : undefined;
}

export function findCallPart(
  step: ChatsStep,
  entriesById: ReadonlyMap<IdEntry, ChatsEntry> | undefined,
): ChatsPart | undefined {
  const entry = entriesById?.get(step.entry);

  if (entry === undefined) return undefined;
  const callId = stepCallId(step);

  if (callId !== undefined) {
    const exact = entry.message.parts.find(
      (part) => part.type === "tool_call" && part.id === callId,
    );

    if (exact !== undefined) return exact;
  }

  return entry.message.parts.find(
    (part) => part.type === "tool_call" && (step.name === undefined || part.name === step.name),
  );
}

export function findCallInput(
  step: ChatsStep,
  entriesById: ReadonlyMap<IdEntry, ChatsEntry> | undefined,
): ApiJSONObject | undefined {
  return step.input ?? findCallPart(step, entriesById)?.input;
}

export function findResultEntry(
  step: ChatsStep,
  entriesById: ReadonlyMap<IdEntry, ChatsEntry> | undefined,
): ChatsEntry | undefined {
  return step.result === undefined ? undefined : entriesById?.get(step.result);
}

export function entrySpokenText(entry: ChatsEntry | undefined): string {
  if (entry === undefined) return "";
  const parts: string[] = [];

  for (const part of entry.message.parts) {
    if (part.type === "text" && part.text !== undefined && part.text.length > 0) {
      parts.push(part.text);
    }
  }

  return parts.join("\n\n");
}

export function stepToolClass(step: ChatsStep, input?: ApiJSONObject): ToolClass {
  const kind = step.tool?.kind;
  const name = step.name;

  if (name !== undefined && (WEB_SEARCH_TOOLS.has(name) || WEB_FETCH_TOOLS.has(name))) {
    return { kind: "custom", label: step.tool?.title ?? name };
  }

  switch (kind) {
    case "edit": {
      const path =
        strField(input, "path") ??
        strField(input, "file_path") ??
        step.edits?.[0]?.path ??
        stripNamePrefix(step.label, name);

      return { kind: "edit", path: path || step.label || "file" };
    }
    case "read": {
      const path =
        strField(input, "path") ??
        strField(input, "file_path") ??
        stripNamePrefix(step.label, name);

      return { kind: "read", path: path || step.label || "file" };
    }
    case "list":
    case "search": {
      const path =
        strField(input, "path") ?? strField(input, "pattern") ?? stripNamePrefix(step.label, name);

      return { kind: "list", path: path || "." };
    }
    case "shell": {
      const rawLabel = step.label ?? "";
      const fallbackCommand = rawLabel.startsWith("$ ") ? rawLabel.slice(2) : rawLabel;
      const command = strField(input, "command") ?? fallbackCommand;
      const description = strField(input, "description");

      return {
        kind: "shell",
        command,
        ...(description !== undefined ? { description } : {}),
      };
    }
    case "delegate": {
      const role = delegateRoleFromName(name);
      const title =
        strField(input, "title") ??
        strField(input, "task") ??
        strField(input, "prompt") ??
        (stripNamePrefix(step.label, name) || step.tool?.title);
      const child = step.child ?? strField(input, "chat") ?? strField(input, "session");

      return {
        kind: "delegate",
        role,
        ...(title !== undefined && title !== "" ? { title } : {}),
        ...(child !== undefined ? { child } : {}),
      };
    }
    case "fetch":
    case "browse":
    case "render":
    case "ask":
    case "other":
    case undefined: {
      const label = step.tool?.title ?? name ?? step.label ?? "Tool";

      return { kind: "custom", label };
    }
  }
}

export function readBrowserStep(
  name: string | undefined,
  input: ApiJSONObject | undefined,
  fallbackLabel?: string,
): BrowserStep | null {
  switch (name) {
    case "browser_open": {
      const url = strField(input, "url") ?? stripNamePrefix(fallbackLabel, name);

      return url ? { tool: "browser_open", args: { url } } : null;
    }
    case "browser_snapshot":
      return { tool: "browser_snapshot", args: { ref: strField(input, "ref") } };
    case "browser_click": {
      const ref = strField(input, "ref") ?? "";
      const button = strField(input, "button");

      return {
        tool: "browser_click",
        args: {
          ref,
          button:
            button === "left" || button === "right" || button === "middle" ? button : undefined,
          double: boolField(input, "double"),
        },
      };
    }
    case "browser_type":
      return {
        tool: "browser_type",
        args: {
          ref: strField(input, "ref") ?? "",
          text: strField(input, "text") ?? "",
          clear: boolField(input, "clear"),
          submit: boolField(input, "submit"),
        },
      };
    case "browser_press":
      return {
        tool: "browser_press",
        args: {
          key: strField(input, "key") ?? stripNamePrefix(fallbackLabel, name),
          ref: strField(input, "ref"),
        },
      };
    case "browser_scroll": {
      const direction = strField(input, "direction");

      return {
        tool: "browser_scroll",
        args: {
          direction:
            direction === "up" ||
            direction === "down" ||
            direction === "top" ||
            direction === "bottom"
              ? direction
              : "down",
          ref: strField(input, "ref"),
          pages: numField(input, "pages"),
        },
      };
    }
    case "browser_wait": {
      const waitFor = strField(input, "for");

      return {
        tool: "browser_wait",
        args: {
          for:
            waitFor === "text" || waitFor === "delay" || waitFor === "loaded" ? waitFor : "loaded",
          text: strField(input, "text"),
          gone: boolField(input, "gone"),
          ms: numField(input, "ms"),
        },
      };
    }
    case "browser_console":
      return {
        tool: "browser_console",
        args: { limit: numField(input, "limit"), clear: boolField(input, "clear") },
      };
    case "browser_capture":
      return { tool: "browser_capture", args: {} };
    case "browser_evaluate":
      return {
        tool: "browser_evaluate",
        args: {
          expression: strField(input, "expression") ?? stripNamePrefix(fallbackLabel, name),
          ref: strField(input, "ref"),
        },
      };
    default:
      return null;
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

export function failureNoticeFromRun(run: ChatsRunView): FailureNotice | undefined {
  if (run.status === "stopped") {
    return { text: "Run stopped.", tone: "neutral", recovery: undefined };
  }

  if (run.status !== "failed" && (run.error === undefined || run.error === "")) {
    return undefined;
  }

  const raw = run.error ?? "";
  const lower = raw.toLowerCase();

  if (
    lower.includes("context window") ||
    lower.includes("context length") ||
    lower.includes("too many tokens")
  ) {
    return {
      text: "This chat no longer fits the model's context window.",
      tone: "danger",
      recovery: "compact",
    };
  }

  if (
    lower.includes("unauthorized") ||
    lower.includes("authentication") ||
    lower.includes("sign-in") ||
    lower.includes("invalid api key")
  ) {
    return {
      text: "The provider rejected the sign-in.",
      tone: "danger",
      recovery: "sign-in",
    };
  }

  if (
    lower.includes("quota") ||
    lower.includes("billing") ||
    lower.includes("insufficient_quota")
  ) {
    return {
      text: "Provider quota reached.",
      tone: "danger",
      recovery: "switch-model",
    };
  }

  if (lower.includes("rate limit") || lower.includes("429")) {
    return {
      text: "Rate limit reached. Try again shortly.",
      tone: "danger",
      recovery: undefined,
    };
  }

  if (lower.includes("overloaded") || lower.includes("529")) {
    return {
      text: "The model is temporarily unavailable. Try again shortly.",
      tone: "danger",
      recovery: undefined,
    };
  }

  return {
    text: oneLine(raw) ?? "Request failed.",
    tone: "danger",
    recovery: undefined,
  };
}
