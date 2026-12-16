import type {
  CanvasView,
  ChatsCallView,
  ChatsEditView,
  ChatsLiveItem,
  ChatsRunView,
  ChatsStep,
  IdChat,
  IdEntry,
  StoreFile,
} from "../server/client.ts";
import { parseTimestampMs } from "./format.ts";
import { FIND_FILES_TOOL, canonicalTool, harnessDetail } from "./harness-tools.ts";
import { partKeys } from "./part-keys.ts";
import { namedTool } from "./tool-words.ts";

/**
 * NEW GLUE, not a port. Reads one `work.watch`/`work.list` snapshot of a turn as the message
 * shapes the ported presentation code reads (the old `@nyte-ai/schema` part, status and tool
 * types, reduced to the fields that code uses). It keeps no state between snapshots.
 */

export type DelegateRole = "task" | "create" | "send" | "await" | "read" | "stop";

/** What kind of tool a call is, with what its line names. */
export type ToolClass =
  | { readonly kind: "read"; readonly path: string }
  | { readonly kind: "list"; readonly path: string }
  | { readonly kind: "edit"; readonly path: string }
  | {
      readonly kind: "search";
      /** The pattern searched for, or the glob files were found by. */
      readonly query: string;
      readonly path?: string;
      /** It found files by name, not text in them. */
      readonly files: boolean;
    }
  | { readonly kind: "shell"; readonly command: string; readonly description?: string }
  | {
      readonly kind: "delegate";
      readonly role: DelegateRole;
      readonly title: string | null;
      readonly child: IdChat | null;
    }
  | {
      readonly kind: "custom";
      readonly label: string;
      /** What the call acted on, for a tool whose words have no subject of their own. */
      readonly detail?: string;
    };

/** An image the tool returned, which `/api/attachments` serves by its path. */
export type ToolFile = StoreFile & { readonly kind: "file" };

/** How a settled tool call ended. */
export type ToolOutcome =
  | {
      readonly kind: "ok";
      readonly content: readonly ({ readonly kind: "text"; readonly text: string } | ToolFile)[];
    }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "rejected"; readonly reason: string }
  | { readonly kind: "stopped" }
  | { readonly kind: "interrupted" };

interface ToolCall {
  readonly call: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>> | null;
  readonly class: ToolClass;
}

/** A tool call running, or settled with its outcome. */
export type ToolPartState =
  | (ToolCall & {
      readonly phase: "running";
      readonly progress: { readonly text: string } | null;
    })
  | (ToolCall & {
      readonly phase: "settled";
      readonly outcome: ToolOutcome;
      readonly changes: { readonly added: number; readonly removed: number } | null;
      readonly edits: readonly ChatsEditView[];
    });

/** Why a run failed, as the server classes it. */
export type FailureClass =
  | "aborted"
  | "rate_limit"
  | "context_window"
  | "quota"
  | "auth"
  | "overloaded"
  | "network"
  | "provider"
  | "runner";

/** A run's failure: its class and the server's message. */
export interface Failure {
  readonly class: FailureClass;
  readonly message: string;
  /** When the provider said its quota resets, in milliseconds since the epoch. */
  readonly resetsAt?: number;
}

/** Whether a message is still being written, settled, or cut off by a failure. */
export type PartStatus =
  | { readonly kind: "live" }
  | { readonly kind: "settled"; readonly endedAt: number | undefined }
  | { readonly kind: "failed"; readonly failure: Failure };

interface PartBase {
  readonly kind: "part";
  readonly id: string;
  /**
   * Set on a text or thinking part, whose `id` changes when its streamed text is saved: the key
   * it keeps through that. Read it with {@linkcode partKey}.
   */
  readonly key?: string;
  readonly at: number;
  readonly status: PartStatus;
}

/** A tool call in a turn, with the calls it made inside its own. */
export type ToolPart = PartBase & {
  readonly partKind: "tool";
  readonly state: ToolPartState;
  readonly elided?: boolean;
  readonly result?: IdEntry;
  /** The entry holding the call, whose part carries its whole input. */
  readonly entry?: IdEntry;
  /** The calls the tool made inside its own, such as a script's, and how many more it made. */
  readonly calls?: readonly ToolPart[];
  readonly moreCalls?: number;
};

/**
 * One piece of a turn: a tool call, text, a thought, a compaction or a canvas. See {@linkcode
 * stepMessages}.
 */
export type Message =
  | ToolPart
  | (PartBase & {
      readonly partKind: "text" | "thinking" | "compaction";
      readonly state: { readonly markdown: string };
    })
  | (PartBase & { readonly partKind: "canvas"; readonly state: CanvasView });

/** What a part is keyed by on screen, the same while it streams and once it is saved. */
export function partKey(message: Pick<Message, "id" | "key">): string {
  return message.key ?? message.id;
}

const OLD_TOOL_KINDS = new Map<string, string>([
  ["bash", "shell"],
  ["write", "edit"],
  ["task", "delegate"],
  ["create", "delegate"],
  ["canvas_render", "render"],
  ["find_files", "search"],
]);

const DELEGATE_TOOLS = new Map<string, DelegateRole>([
  ["task", "task"],
  ["create", "create"],
  ["send", "send"],
  ["await", "await"],
  ["read_agent", "read"],
  ["stop", "stop"],
]);

function inputText(input: ChatsStep["input"], ...keys: readonly string[]): string | undefined {
  return keys
    .map((key) => input?.[key])
    .find((value): value is string => typeof value === "string" && value.trim() !== "");
}

function labelSubject(
  step: Pick<ChatsStep, "name" | "label">,
  separator: string,
): string | undefined {
  const label = step.label ?? "";
  const prefix = `${step.name ?? ""}${separator}`;
  if (!label.startsWith(prefix)) return undefined;
  const subject = label.slice(prefix.length).trim();
  return subject === "" || subject.startsWith("{") ? undefined : subject;
}

function agentTitle(text: string): string {
  const line = Array.from(text.trim().split("\n")[0] ?? "");

  return line.length > 60 ? `${line.slice(0, 60).join("").trim()}…` : line.join("");
}

/**
 * The old class of a tool step, read from the server's `tool.kind`, the tool name and its small
 * input. A harness's call reads as the Nyte tool it stands for (see {@linkcode canonicalTool}),
 * not by the server's view of the harness's name, and with the harness's own keys, such as
 * `file_path` for `path` and `description` for `title`. A `list` with no path lists
 * the chat's folder. A delegate is titled as the server titles its chat, by its `title` or its
 * task's first line cut to 60 characters, so a card and the chat's row agree. A tool with no
 * words of its own reads by the title its extension gave it, and a step the server can't classify
 * (an engine's own tool that no extension presents) falls back to its name, which reads as
 * "Ran <name>".
 */
export function toolClass(
  step: Pick<ChatsStep, "name" | "label" | "tool" | "input" | "edits" | "child">,
): ToolClass {
  const stored = step.name ?? "";
  const called = canonicalTool(stored, step.input);
  const { name, input } = called;
  const tool = name === stored ? step.tool : undefined;
  const path = inputText(input, "path", "file_path", "notebook_path");

  const kind = tool?.kind ?? OLD_TOOL_KINDS.get(name) ?? name;

  switch (kind) {
    case "edit": {
      const edited = path ?? step.edits?.[0]?.path ?? labelSubject(step, " ");
      if (edited !== undefined) return { kind: "edit", path: edited };
      break;
    }
    case "search": {
      const query = inputText(input, "query", "pattern");
      if (query === undefined) break;
      const files = name === FIND_FILES_TOOL;
      return path === undefined
        ? { kind: "search", query, files }
        : { kind: "search", query, path, files };
    }
    case "shell": {
      const label = step.label ?? "";
      const command =
        inputText(input, "command") ?? (label.startsWith("$ ") ? label.slice(2) : undefined);
      const description = inputText(input, "description");
      if (command !== undefined) {
        return description === undefined
          ? { kind: "shell", command }
          : { kind: "shell", command, description };
      }
      break;
    }
    case "read":
    case "list": {
      const place = path ?? (name === "list" ? "." : undefined);
      if (place !== undefined) return { kind, path: place };
      break;
    }
    case "delegate": {
      const role =
        name === "delegate"
          ? input?.["background"] === true || input?.["run_in_background"] === true
            ? "create"
            : "task"
          : DELEGATE_TOOLS.get(name);
      if (role === undefined) break;
      const task = inputText(input, "title", "description", "task") ?? labelSubject(step, ": ");
      const named = inputText(input, "chat");
      return {
        kind: "delegate",
        role,
        title: task === undefined ? null : agentTitle(task),
        child: step.child ?? (named?.startsWith("chat_") === true ? named : null),
      };
    }
    case "script":
      return { kind: "custom", label: "codemode" };
    case "render": {
      if (name === "canvas_preview") return { kind: "custom", label: "Previewing canvas" };
      const title = inputText(input, "title") ?? labelSubject(step, " ");
      if (title === undefined) break;
      const updates = typeof input?.["canvas"] === "string";
      return { kind: "custom", label: `${updates ? "Updating" : "Rendering"} ${title}` };
    }
    default:
      break;
  }

  const extension = tool?.extension;
  if (extension?.startsWith("mcp_") === true) {
    const named = name.startsWith(extension) ? name.slice(extension.length) : name;
    const server = extension.replace(/^mcp_+/u, "");
    return { kind: "custom", label: `${server}: ${tool?.title ?? named.replace(/^_+/u, "")}` };
  }
  const title = tool?.title;
  if (title !== undefined && namedTool(name) === undefined) return { kind: "custom", label: title };
  const label = name === "" ? (step.label ?? "tool") : name;
  const detail = harnessDetail(called);
  return detail === undefined ? { kind: "custom", label } : { kind: "custom", label, detail };
}

/** How the run that wrote a turn ended, or that it still runs. */
export type RunState = "running" | "completed" | "stopped" | "failed";

/** Reads a run's status as a {@linkcode RunState}. */
export function runState(run: ChatsRunView | undefined): RunState {
  switch (run?.status) {
    case "queued":
    case "running":
    case "stopping":
    case "unresponsive":
      return "running";
    case "stopped":
      return "stopped";
    case "failed":
      return "failed";
    case "completed":
    case undefined:
      return "completed";
  }
}

/**
 * A run's failure, with the class its engine gave it. A run that ended without one, as runs did
 * before engines sent it, is classed from the words of its error. A chat's row carries its newest
 * run's, so it reads the same way.
 */
export function runFailure(
  run: Pick<ChatsRunView, "status" | "error" | "failure" | "resets_at"> | undefined,
): Failure | undefined {
  if (run?.status !== "failed") return undefined;
  const message = run.error ?? "";
  if (run.failure !== undefined) {
    return run.resets_at === undefined
      ? { class: run.failure, message }
      : { class: run.failure, message, resetsAt: parseTimestampMs(run.resets_at) };
  }
  const lower = message.toLowerCase();
  const has = (...words: readonly string[]): boolean => words.some((word) => lower.includes(word));

  const failureClass: FailureClass = has("context window", "context length", "too many tokens")
    ? "context_window"
    : has("unauthorized", "authentication", "sign-in", "invalid api key")
      ? "auth"
      : has("quota", "billing")
        ? "quota"
        : has("rate limit") || /\b429\b/u.test(lower)
          ? "rate_limit"
          : has("overloaded") || /\b529\b/u.test(lower)
            ? "overloaded"
            : has("econnreset", "network", "fetch failed", "socket hang up")
              ? "network"
              : "provider";

  return { class: failureClass, message };
}

function toolOutcome(
  step: Pick<ChatsStep, "text" | "outcome" | "images">,
  run: RunState,
): ToolOutcome {
  const text = step.text ?? "";
  switch (step.outcome) {
    case "error":
      return { kind: "failed", message: text };
    case "stopped":
      return { kind: "stopped" };
    case "unknown":
      return run === "stopped" ? { kind: "stopped" } : { kind: "interrupted" };
    case "ok":
    case undefined:
      return {
        kind: "ok",
        content: [
          ...(text === "" ? [] : [{ kind: "text" as const, text }]),
          ...(step.images ?? []).map((image): ToolFile => ({ kind: "file", ...image })),
        ],
      };
  }
}

function openStatus(run: RunState): PartStatus {
  switch (run) {
    case "running":
      return { kind: "live" };
    case "stopped":
      return { kind: "failed", failure: { class: "aborted", message: "" } };
    case "failed":
    case "completed":
      return { kind: "failed", failure: { class: "runner", message: "" } };
  }
}

function nestedMessage(call: ChatsCallView, run: RunState): ToolPart {
  const called = canonicalTool(call.name, call.input);
  const state = {
    call: call.id,
    name: called.name,
    args: called.input ?? null,
    class: toolClass(call),
  };

  return {
    kind: "part",
    id: call.id,
    at: parseTimestampMs(call.created_at),
    partKind: "tool",
    status: call.outcome === undefined ? openStatus(run) : { kind: "settled", endedAt: undefined },
    state:
      call.outcome === undefined
        ? { ...state, phase: "running", progress: null }
        : { ...state, phase: "settled", outcome: toolOutcome(call, run), changes: null, edits: [] },
  };
}

/** What {@linkcode stepMessages} reads: a turn's steps, its live items and its run. */
export interface TurnWork {
  readonly steps: readonly ChatsStep[];
  /** The live items of the chat's live run; only the latest turn passes any. */
  readonly live: readonly ChatsLiveItem[];
  /** The turn's answer; its text renders as the reply, not as a step. */
  readonly answer: IdEntry | undefined;
  readonly run: RunState;
  /** The chat's canvases by the call that first drew each; each shows right after its call. */
  readonly canvases?: ReadonlyMap<string, CanvasView>;
  /** The turn the steps are of, which keys the parts of its first message apart from other turns'. */
  readonly turn?: IdEntry;
  /** The texts read whole for steps the server sent cut short, by step key. */
  readonly whole?: ReadonlyMap<string, string>;
}

/** The turn's steps, then its unsaved live thinking and text, as messages in order. */
export function stepMessages({
  steps,
  live,
  answer,
  run,
  canvases,
  turn,
  whole,
}: TurnWork): readonly Message[] {
  const keys = partKeys(turn ?? "", steps);
  const progress = new Map(
    live.flatMap((item) => (item.kind === "tool" ? [[`call:${item.id}`, item.text]] : [])),
  );
  const messages: Message[] = [];
  let lastAt = 0;

  for (const step of steps) {
    const at = parseTimestampMs(step.started_at ?? step.created_at);
    lastAt = parseTimestampMs(step.created_at);
    const settled: PartStatus = {
      kind: "settled",
      endedAt: step.ended_at === undefined ? undefined : parseTimestampMs(step.ended_at),
    };

    switch (step.kind) {
      case "thinking":
      case "compaction":
        messages.push({
          kind: "part",
          id: step.key,
          key: keys.saved.get(step.key),
          at,
          status: settled,
          partKind: step.kind,
          state: { markdown: whole?.get(step.key) ?? step.text ?? "" },
        });
        break;
      case "text":
        if (step.entry === answer) break;
        messages.push({
          kind: "part",
          id: step.key,
          key: keys.saved.get(step.key),
          at,
          status: settled,
          partKind: "text",
          state: { markdown: whole?.get(step.key) ?? step.text ?? "" },
        });
        break;
      case "tool": {
        const called = canonicalTool(step.name ?? "", step.input);
        const call = {
          call: step.key,
          name: called.name,
          args: called.input ?? null,
          class: toolClass(step),
        };
        const done = step.result !== undefined || step.outcome !== undefined;
        const edits = step.edits ?? [];
        messages.push({
          kind: "part",
          id: step.key,
          at,
          partKind: "tool",
          elided: (step.clipped ?? 0) > 0,
          entry: step.entry,
          ...(step.result === undefined ? {} : { result: step.result }),
          ...(step.calls === undefined
            ? {}
            : {
                calls: step.calls.map((nested) => nestedMessage(nested, run)),
                moreCalls: step.more_calls ?? 0,
              }),
          status: done ? settled : openStatus(run),
          state: done
            ? {
                ...call,
                phase: "settled",
                outcome: toolOutcome(step, run),
                changes:
                  edits.length === 0
                    ? null
                    : {
                        added: edits.reduce((sum, edit) => sum + edit.added, 0),
                        removed: edits.reduce((sum, edit) => sum + edit.removed, 0),
                      },
                edits,
              }
            : {
                ...call,
                phase: "running",
                progress: progress.has(step.key) ? { text: progress.get(step.key) ?? "" } : null,
              },
        });
        const drawn = canvases?.get(step.key.replace(/^call:/u, ""));
        if (drawn !== undefined) {
          messages.push({
            kind: "part",
            id: `canvas:${drawn.canvas}`,
            at,
            status: settled,
            partKind: "canvas",
            state: drawn,
          });
        }
        break;
      }
    }
  }

  const streamed = { text: 0, thinking: 0 };

  for (const item of live) {
    if (item.kind !== "thinking" && item.kind !== "text") continue;
    messages.push({
      kind: "part",
      id: item.id,
      key: keys.live(item.kind, streamed[item.kind]),
      at: lastAt,
      status: { kind: "live" },
      partKind: item.kind,
      state: { markdown: item.text },
    });
    streamed[item.kind] += 1;
  }

  const saved = new Set(steps.map((step) => step.key));

  for (const item of live) {
    const key = `call:${item.id}`;
    if (item.kind !== "tool" || item.name === undefined || saved.has(key)) continue;
    const called = canonicalTool(item.name, item.input);
    messages.push({
      kind: "part",
      id: key,
      at: lastAt,
      partKind: "tool",
      status: { kind: "live" },
      state: {
        call: key,
        name: called.name,
        args: called.input ?? null,
        class: toolClass(item),
        phase: "running",
        progress: item.text === "" ? null : { text: item.text },
      },
    });
  }

  return messages;
}
