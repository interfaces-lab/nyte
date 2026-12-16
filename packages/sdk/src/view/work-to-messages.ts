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
  if (input === undefined) return undefined;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (key === undefined) continue;
    const value = input[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return undefined;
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

interface Called {
  readonly name: string;
  readonly input: ChatsStep["input"];
}

function actionCall(name: string, input: ChatsStep["input"], label: string | undefined): Called {
  if (name !== "browser") return { name, input };
  if (input === undefined) {
    const action = label?.split(" ")[1];
    return { name: action === undefined ? name : `browser_${action}`, input };
  }
  const { action, ...args } = input;
  return typeof action === "string" ? { name: `browser_${action}`, input: args } : { name, input };
}

function toolClassFor(
  step: Pick<ChatsStep, "label" | "tool" | "edits" | "child">,
  { name, input }: Called,
): ToolClass {
  const { tool } = step;
  const path = inputText(input, "path");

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
      const files = name === "find_files";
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
          ? input?.["background"] === true
            ? "create"
            : "task"
          : DELEGATE_TOOLS.get(name);
      if (role === undefined) break;
      const task = inputText(input, "title", "task") ?? labelSubject(step, ": ");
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
  const named = namedTool(name);
  const title = tool?.title;
  if (title !== undefined && named === undefined) return { kind: "custom", label: title };
  const label = name === "" ? (step.label ?? "tool") : name;
  const detail = named?.subject === undefined ? undefined : inputText(input, named.subject);
  return detail === undefined ? { kind: "custom", label } : { kind: "custom", label, detail };
}

/**
 * The old class of a tool step, read from the server's `tool.kind`, the tool name and its small
 * input. An agent harness's call arrives as the Nyte tool it stands for, so it reads as Nyte's
 * own does. The browser tool's call reads as its action, such as `browser_open`. A `list` with no
 * path lists the chat's folder. A delegate is titled as the server titles its chat, by its `title`
 * or its task's first line cut to 60 characters, so a card and the chat's row agree. A tool with
 * no words of its own reads by the title its extension gave it, and a step the server can't
 * classify (an engine's own tool that no extension presents) falls back to its name, which reads
 * as "Ran <name>".
 */
export function toolClass(
  step: Pick<ChatsStep, "name" | "label" | "tool" | "input" | "edits" | "child">,
): ToolClass {
  return toolClassFor(step, actionCall(step.name ?? "", step.input, step.label));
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
  const called = actionCall(call.name, call.input, call.label);
  const state = {
    call: call.id,
    name: called.name,
    args: called.input ?? null,
    class: toolClassFor(call, called),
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

type RunningToolPart = Omit<ToolPart, "state"> & {
  readonly state: Extract<ToolPartState, { readonly phase: "running" }>;
};

interface OpenToolRef {
  readonly stepIndex: number;
  readonly msgIndex: number;
  readonly stepKey: string;
  readonly baseTool: RunningToolPart;
}

interface CachedTextLikeStep {
  readonly kind: "text-like";
  readonly at: number;
  readonly createdAt: number;
  readonly settled: PartStatus;
  savedKey: string | undefined;
  wholeText: string | undefined;
  message: Message;
}

interface CachedSettledToolStep {
  readonly kind: "tool-settled";
  readonly at: number;
  readonly createdAt: number;
  readonly settled: PartStatus;
  readonly call: ToolCall;
  readonly runSensitive: boolean;
  run: RunState;
  message: ToolPart;
  canvasView: CanvasView | undefined;
  canvasMessage: Message | undefined;
}

interface CachedRunningToolStep {
  readonly kind: "tool-running";
  readonly at: number;
  readonly createdAt: number;
  readonly settled: PartStatus;
  readonly call: ToolCall;
  run: RunState;
  message: RunningToolPart;
  canvasView: CanvasView | undefined;
  canvasMessage: Message | undefined;
}

type CachedStepEntry = CachedTextLikeStep | CachedSettledToolStep | CachedRunningToolStep;

interface SettledStepsCache {
  readonly steps: readonly ChatsStep[];
  readonly answer: IdEntry | undefined;
  readonly run: RunState;
  readonly canvases: ReadonlyMap<string, CanvasView> | undefined;
  readonly canvasesSize: number;
  readonly turn: IdEntry | undefined;
  readonly whole: ReadonlyMap<string, string> | undefined;
  readonly wholeSize: number;
  readonly messages: readonly Message[];
  readonly stepMessageStart: readonly number[];
  readonly stepLastAt: readonly number[];
  readonly lastAt: number;
  readonly openTools: readonly OpenToolRef[];
  savedKeys: ReadonlySet<string> | undefined;
}

const EMPTY_MESSAGES: readonly Message[] = [];
const EMPTY_OPEN_TOOLS: readonly OpenToolRef[] = [];
const stepConversionCache = new WeakMap<ChatsStep, CachedStepEntry>();
const settledStepsCache = new WeakMap<readonly ChatsStep[], SettledStepsCache>();
const settledPrefixCache = new WeakMap<ChatsStep, SettledStepsCache>();

function buildSettledToolMessage(
  step: ChatsStep,
  at: number,
  settled: PartStatus,
  call: ToolCall,
  run: RunState,
): ToolPart {
  const edits = step.edits ?? [];
  let changes: { readonly added: number; readonly removed: number } | null = null;
  if (edits.length > 0) {
    let added = 0;
    let removed = 0;
    for (let j = 0; j < edits.length; j++) {
      const edit = edits[j];
      if (edit !== undefined) {
        added += edit.added;
        removed += edit.removed;
      }
    }
    changes = { added, removed };
  }
  return {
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
    status: settled,
    state: {
      ...call,
      phase: "settled",
      outcome: toolOutcome(step, run),
      changes,
      edits,
    },
  };
}

function buildRunningToolMessage(
  step: ChatsStep,
  at: number,
  call: ToolCall,
  run: RunState,
): RunningToolPart {
  return {
    kind: "part",
    id: step.key,
    at,
    partKind: "tool",
    elided: (step.clipped ?? 0) > 0,
    entry: step.entry,
    ...(step.calls === undefined
      ? {}
      : {
          calls: step.calls.map((nested) => nestedMessage(nested, run)),
          moreCalls: step.more_calls ?? 0,
        }),
    status: openStatus(run),
    state: {
      ...call,
      phase: "running",
      progress: null,
    },
  };
}

function resolveCanvasMessage(
  step: ChatsStep,
  entry: CachedSettledToolStep | CachedRunningToolStep,
  canvases: ReadonlyMap<string, CanvasView> | undefined,
  canvasesSize: number,
): Message | undefined {
  if (canvases === undefined || canvasesSize === 0) return undefined;
  const callId = step.key.startsWith("call:") ? step.key.slice(5) : step.key;
  const drawn = canvases.get(callId);
  if (drawn === undefined) return undefined;
  if (entry.canvasView === drawn && entry.canvasMessage !== undefined) return entry.canvasMessage;
  const message: Message = {
    kind: "part",
    id: `canvas:${drawn.canvas}`,
    at: entry.at,
    status: entry.settled,
    partKind: "canvas",
    state: drawn,
  };
  entry.canvasView = drawn;
  entry.canvasMessage = message;
  return message;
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
  let progress: Map<string, string> | undefined;
  let hasNamedLiveTool = false;
  for (let i = 0; i < live.length; i++) {
    const item = live[i];
    if (item !== undefined && item.kind === "tool") {
      if (item.name !== undefined) hasNamedLiveTool = true;
      progress ??= new Map<string, string>();
      progress.set(`call:${item.id}`, item.text);
    }
  }

  const canvasesSize = canvases?.size ?? 0;
  const wholeSize = whole?.size ?? 0;
  const cached = settledStepsCache.get(steps);
  let baseMessages: readonly Message[];
  let lastAt: number;
  let openTools: readonly OpenToolRef[];
  let cacheEntry: SettledStepsCache | undefined;

  if (steps.length === 0) {
    baseMessages = EMPTY_MESSAGES;
    lastAt = 0;
    openTools = EMPTY_OPEN_TOOLS;
  } else if (
    cached !== undefined &&
    cached.answer === answer &&
    cached.run === run &&
    cached.canvases === canvases &&
    cached.canvasesSize === canvasesSize &&
    cached.turn === turn &&
    cached.whole === whole &&
    cached.wholeSize === wholeSize
  ) {
    baseMessages = cached.messages;
    lastAt = cached.lastAt;
    openTools = cached.openTools;
    cacheEntry = cached;
  } else {
    const first = steps[0];
    const prefix = first === undefined ? undefined : settledPrefixCache.get(first);
    let startIndex = 0;
    let built: Message[];
    let stepMessageStart: number[];
    let stepLastAt: number[];
    let nextOpenTools: OpenToolRef[];
    let reusableSavedKeys: ReadonlySet<string> | undefined;

    if (
      prefix !== undefined &&
      prefix.answer === answer &&
      prefix.run === run &&
      prefix.canvases === canvases &&
      prefix.canvasesSize === canvasesSize &&
      prefix.turn === turn &&
      prefix.whole === whole &&
      prefix.wholeSize === wholeSize
    ) {
      const limit = Math.min(steps.length, prefix.steps.length);
      let matched = 0;
      while (matched < limit && steps[matched] === prefix.steps[matched]) {
        matched += 1;
      }
      if (matched > 0) {
        const msgCut =
          matched === prefix.steps.length
            ? prefix.messages.length
            : (prefix.stepMessageStart[matched] ?? 0);
        built = prefix.messages.slice(0, msgCut);
        stepMessageStart = prefix.stepMessageStart.slice(0, matched);
        stepLastAt = prefix.stepLastAt.slice(0, matched);
        lastAt = stepLastAt[matched - 1] ?? 0;
        nextOpenTools =
          prefix.openTools.length === 0
            ? []
            : prefix.openTools.filter((entry) => entry.stepIndex < matched);
        startIndex = matched;
        if (matched === prefix.steps.length && prefix.savedKeys !== undefined) {
          reusableSavedKeys = prefix.savedKeys;
        }
      } else {
        built = [];
        stepMessageStart = [];
        stepLastAt = [];
        lastAt = 0;
        nextOpenTools = [];
      }
    } else {
      built = [];
      stepMessageStart = [];
      stepLastAt = [];
      lastAt = 0;
      nextOpenTools = [];
    }

    for (let i = startIndex; i < steps.length; i++) {
      stepMessageStart.push(built.length);
      const step = steps[i];
      if (step === undefined) {
        stepLastAt.push(lastAt);
        continue;
      }

      if (step.kind === "text" && step.entry === answer) {
        lastAt = parseTimestampMs(step.created_at);
        stepLastAt.push(lastAt);
        continue;
      }

      const existing = stepConversionCache.get(step);

      switch (step.kind) {
        case "thinking":
        case "compaction":
        case "text": {
          const savedKey = step.kind === "compaction" ? undefined : keys.saved.get(step.key);
          const wholeText = wholeSize > 0 ? whole?.get(step.key) : undefined;
          if (existing !== undefined && existing.kind === "text-like") {
            lastAt = existing.createdAt;
            if (existing.savedKey !== savedKey || existing.wholeText !== wholeText) {
              existing.savedKey = savedKey;
              existing.wholeText = wholeText;
              existing.message = {
                kind: "part",
                id: step.key,
                key: savedKey,
                at: existing.at,
                status: existing.settled,
                partKind: step.kind,
                state: { markdown: wholeText ?? step.text ?? "" },
              };
            }
            built.push(existing.message);
          } else {
            const at = parseTimestampMs(step.started_at ?? step.created_at);
            const createdAt = parseTimestampMs(step.created_at);
            lastAt = createdAt;
            const settled: PartStatus = {
              kind: "settled",
              endedAt: step.ended_at === undefined ? undefined : parseTimestampMs(step.ended_at),
            };
            const message: Message = {
              kind: "part",
              id: step.key,
              key: savedKey,
              at,
              status: settled,
              partKind: step.kind,
              state: { markdown: wholeText ?? step.text ?? "" },
            };
            stepConversionCache.set(step, {
              kind: "text-like",
              at,
              createdAt,
              settled,
              savedKey,
              wholeText,
              message,
            });
            built.push(message);
          }
          break;
        }
        case "tool": {
          const done = step.result !== undefined || step.outcome !== undefined;
          let toolEntry: CachedSettledToolStep | CachedRunningToolStep;
          if (done) {
            let entry: CachedSettledToolStep;
            if (existing !== undefined && existing.kind === "tool-settled") {
              entry = existing;
              if (entry.runSensitive && entry.run !== run) {
                entry.run = run;
                entry.message = buildSettledToolMessage(
                  step,
                  entry.at,
                  entry.settled,
                  entry.call,
                  run,
                );
              }
            } else {
              const at = parseTimestampMs(step.started_at ?? step.created_at);
              const createdAt = parseTimestampMs(step.created_at);
              const settled: PartStatus = {
                kind: "settled",
                endedAt: step.ended_at === undefined ? undefined : parseTimestampMs(step.ended_at),
              };
              const called = actionCall(step.name ?? "", step.input, step.label);
              const call: ToolCall = {
                call: step.key,
                name: called.name,
                args: called.input ?? null,
                class: toolClassFor(step, called),
              };
              const runSensitive = step.outcome === "unknown" || step.calls !== undefined;
              entry = {
                kind: "tool-settled",
                at,
                createdAt,
                settled,
                call,
                runSensitive,
                run,
                message: buildSettledToolMessage(step, at, settled, call, run),
                canvasView: undefined,
                canvasMessage: undefined,
              };
              stepConversionCache.set(step, entry);
            }
            toolEntry = entry;
            lastAt = entry.createdAt;
            built.push(entry.message);
          } else {
            let entry: CachedRunningToolStep;
            if (existing !== undefined && existing.kind === "tool-running") {
              entry = existing;
              if (entry.run !== run) {
                entry.run = run;
                entry.message = buildRunningToolMessage(step, entry.at, entry.call, run);
              }
            } else {
              const at = parseTimestampMs(step.started_at ?? step.created_at);
              const createdAt = parseTimestampMs(step.created_at);
              const settled: PartStatus = {
                kind: "settled",
                endedAt: step.ended_at === undefined ? undefined : parseTimestampMs(step.ended_at),
              };
              const called = actionCall(step.name ?? "", step.input, step.label);
              const call: ToolCall = {
                call: step.key,
                name: called.name,
                args: called.input ?? null,
                class: toolClassFor(step, called),
              };
              entry = {
                kind: "tool-running",
                at,
                createdAt,
                settled,
                call,
                run,
                message: buildRunningToolMessage(step, at, call, run),
                canvasView: undefined,
                canvasMessage: undefined,
              };
              stepConversionCache.set(step, entry);
            }
            toolEntry = entry;
            lastAt = entry.createdAt;
            const msgIndex = built.length;
            built.push(entry.message);
            nextOpenTools.push({
              stepIndex: i,
              msgIndex,
              stepKey: step.key,
              baseTool: entry.message,
            });
          }
          const canvasMessage = resolveCanvasMessage(step, toolEntry, canvases, canvasesSize);
          if (canvasMessage !== undefined) built.push(canvasMessage);
          break;
        }
      }
      stepLastAt.push(lastAt);
    }

    let nextSavedKeys: ReadonlySet<string> | undefined;
    if (reusableSavedKeys !== undefined) {
      if (startIndex === steps.length) {
        nextSavedKeys = reusableSavedKeys;
      } else {
        const grown = new Set(reusableSavedKeys);
        for (let i = startIndex; i < steps.length; i++) {
          const step = steps[i];
          if (step !== undefined) grown.add(step.key);
        }
        nextSavedKeys = grown;
      }
    }

    baseMessages = built;
    openTools = nextOpenTools.length === 0 ? EMPTY_OPEN_TOOLS : nextOpenTools;
    cacheEntry = {
      steps,
      answer,
      run,
      canvases,
      canvasesSize,
      turn,
      whole,
      wholeSize,
      messages: built,
      stepMessageStart,
      stepLastAt,
      lastAt,
      openTools,
      savedKeys: nextSavedKeys,
    };
    settledStepsCache.set(steps, cacheEntry);
    if (first !== undefined) settledPrefixCache.set(first, cacheEntry);
  }

  if (live.length === 0) return baseMessages;

  const messages = baseMessages.slice();

  if (progress !== undefined && openTools.length > 0) {
    for (let i = 0; i < openTools.length; i++) {
      const open = openTools[i];
      if (open === undefined) continue;
      const text = progress.get(open.stepKey);
      if (text !== undefined) {
        messages[open.msgIndex] = {
          ...open.baseTool,
          state: { ...open.baseTool.state, progress: { text } },
        };
      }
    }
  }

  let streamedText = 0;
  let streamedThinking = 0;

  for (let i = 0; i < live.length; i++) {
    const item = live[i];
    if (item === undefined || (item.kind !== "thinking" && item.kind !== "text")) continue;
    const nth = item.kind === "text" ? streamedText++ : streamedThinking++;
    messages.push({
      kind: "part",
      id: item.id,
      key: keys.live(item.kind, nth),
      at: lastAt,
      status: { kind: "live" },
      partKind: item.kind,
      state: { markdown: item.text },
    });
  }

  if (hasNamedLiveTool) {
    let saved = cacheEntry?.savedKeys;
    if (saved === undefined) {
      const set = new Set<string>();
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        if (step !== undefined) set.add(step.key);
      }
      saved = set;
      if (cacheEntry !== undefined) cacheEntry.savedKeys = set;
    }

    for (let i = 0; i < live.length; i++) {
      const item = live[i];
      if (item === undefined || item.kind !== "tool" || item.name === undefined) continue;
      const key = `call:${item.id}`;
      if (saved.has(key)) continue;
      const called = actionCall(item.name, item.input, item.label);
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
          class: toolClassFor(item, called),
          phase: "running",
          progress: item.text === "" ? null : { text: item.text },
        },
      });
    }
  }

  return messages;
}
