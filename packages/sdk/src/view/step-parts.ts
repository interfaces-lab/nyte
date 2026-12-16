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
import type { ToolVerbs } from "./tool-words.ts";

/**
 * NEW GLUE, not a port. Reads one `work.watch`/`work.list` snapshot of a turn, with the live run's
 * items, as the parts the transcript lays out: each step once, with what the run's state decides
 * about it, such as whether an open call still runs or was cut off.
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
  | { readonly kind: "script" }
  | { readonly kind: "mcp"; readonly server: string; readonly title: string }
  | {
      readonly kind: "custom";
      /** What the line calls the tool: its title, or its name. */
      readonly name: string;
      /** Its own words, such as "Searching web". Without them its line reads "Ran <name>". */
      readonly verbs?: ToolVerbs;
      /** What the call acted on, read after its verb. */
      readonly detail?: string;
    };

/**
 * How far a tool call got: running, ended with how, or cut off when its run ended before it did.
 * A call cut off by the owner's stop reads as stopped, and by anything else as interrupted.
 */
export type ToolPhase = "running" | "ok" | "failed" | "stopped" | "interrupted";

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

interface PartBase {
  readonly id: string;
  /**
   * Set on a text or thinking part, whose `id` changes when its streamed text is saved: the key
   * it keeps through that. Read it with {@linkcode partKey}.
   */
  readonly key?: string;
  readonly at: number;
  /** When its step ended, once it did and said so. */
  readonly endedAt?: number;
}

/**
 * A tool call in a turn: the Nyte tool it reads as, how far it got, what it gave back, and the
 * calls it made inside its own.
 */
export interface ToolPart extends PartBase {
  readonly kind: "tool";
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>> | null;
  readonly class: ToolClass;
  readonly phase: ToolPhase;
  /** What it printed so far while it runs; once it ended, its result's text or why it failed. */
  readonly output: string;
  /** The images it returned, which `/api/attachments` serves by their paths. */
  readonly images: readonly StoreFile[];
  readonly edits: readonly ChatsEditView[];
  readonly elided?: boolean;
  readonly result?: IdEntry;
  /** The entry holding the call, whose part carries its whole input. */
  readonly entry?: IdEntry;
  /** The calls the tool made inside its own, such as a script's, and how many more it made. */
  readonly calls?: readonly ToolPart[];
  readonly moreCalls?: number;
}

interface ProseBase extends PartBase {
  /** It is still being written. */
  readonly live: boolean;
  readonly markdown: string;
}

/** Text the agent wrote in a turn. */
export type TextPart = ProseBase & { readonly kind: "text" };

/** A thought in a turn. */
export type ThinkingPart = ProseBase & { readonly kind: "thinking" };

/** Where the chat was compacted, with the summary that took the place of what came before. */
export type CompactionPart = ProseBase & { readonly kind: "compaction" };

/** A canvas, which shows right after the call that first drew it. */
export type CanvasPart = PartBase & { readonly kind: "canvas"; readonly canvas: CanvasView };

/** One piece of a turn. See {@linkcode turnParts}. */
export type TurnPart = ToolPart | TextPart | ThinkingPart | CompactionPart | CanvasPart;

/** What a part is keyed by on screen, the same while it streams and once it is saved. */
export function partKey(part: Pick<TurnPart, "id" | "key">): string {
  return part.key ?? part.id;
}

const OLD_TOOL_KINDS = new Map<string, string>([
  ["bash", "shell"],
  ["write", "edit"],
  ["task", "delegate"],
  ["create", "delegate"],
  ["canvas_render", "render"],
  ["find_files", "search"],
  ["codemode", "script"],
]);

const MCP_NAME = /^mcp__(?<server>.+?)__(?<title>.+)$/u;

const UPDATE_VERBS: ToolVerbs = { running: "Updating", past: "Updated" };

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
      return { kind: "script" };
    default:
      break;
  }

  const extension = tool?.extension;
  if (extension?.startsWith("mcp_") === true) {
    const named = name.startsWith(extension) ? name.slice(extension.length) : name;
    return {
      kind: "mcp",
      server: extension.replace(/^mcp_+/u, ""),
      title: tool?.title ?? named.replace(/^_+/u, ""),
    };
  }
  const mcp = MCP_NAME.exec(name)?.groups;
  if (mcp?.server !== undefined && mcp.title !== undefined) {
    return { kind: "mcp", server: mcp.server, title: mcp.title };
  }
  const words = namedTool(name);
  if (words === undefined) {
    const title = tool?.title;
    return title === undefined
      ? { kind: "custom", name: name === "" ? (step.label ?? "tool") : name }
      : { kind: "custom", name: title, verbs: { running: title, past: title } };
  }
  const verbs =
    name === "canvas_render" && typeof input?.["canvas"] === "string" ? UPDATE_VERBS : words.verbs;
  const detail =
    words.subject === undefined
      ? words.detail
      : (inputText(input, words.subject) ?? labelSubject(step, " ") ?? words.detail);
  const shown = tool?.title ?? name;
  return detail === undefined
    ? { kind: "custom", name: shown, verbs }
    : { kind: "custom", name: shown, verbs, detail };
}

/**
 * The class of a tool step, read from the server's `tool.kind`, the tool name and its small
 * input. An agent harness's call arrives as the Nyte tool it stands for, so it reads as Nyte's
 * own does. The browser tool's call reads as its action, such as `browser_open`. A `list` with no
 * path lists the chat's folder. A delegate is titled as the server titles its chat, by its `title`
 * or its task's first line cut to 60 characters, so a card and the chat's row agree. An MCP tool
 * reads as its title in its server, from its extension or from its `mcp__<server>__<tool>` name.
 * A tool with words of its own reads by them, and one without reads as the title its extension
 * gave it. A step the server can't classify (an engine's own tool that no extension presents)
 * falls back to its name, which reads as "Ran <name>".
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

type ToolCall = Pick<ToolPart, "name" | "args" | "class">;

type CallState = Pick<
  ToolPart,
  "name" | "args" | "class" | "phase" | "output" | "images" | "edits"
>;

const NONE: readonly never[] = [];

function openState(call: ToolCall, run: RunState): CallState {
  const phase = run === "running" ? "running" : run === "stopped" ? "stopped" : "interrupted";

  return { ...call, phase, output: "", images: NONE, edits: NONE };
}

function endedState(
  call: ToolCall,
  ended: Pick<ChatsStep, "text" | "outcome" | "images" | "edits">,
  run: RunState,
): CallState {
  const phase: ToolPhase =
    ended.outcome === "error"
      ? "failed"
      : ended.outcome === "stopped"
        ? "stopped"
        : ended.outcome === "unknown"
          ? run === "stopped"
            ? "stopped"
            : "interrupted"
          : "ok";

  return {
    ...call,
    phase,
    output: phase === "ok" || phase === "failed" ? (ended.text ?? "") : "",
    images: phase === "ok" ? (ended.images ?? NONE) : NONE,
    edits: ended.edits ?? NONE,
  };
}

function nestedPart(nested: ChatsCallView, run: RunState): ToolPart {
  const called = actionCall(nested.name, nested.input, nested.label);
  const call = {
    name: called.name,
    args: called.input ?? null,
    class: toolClassFor(nested, called),
  };

  return {
    id: nested.id,
    at: parseTimestampMs(nested.created_at),
    kind: "tool",
    ...(nested.outcome === undefined ? openState(call, run) : endedState(call, nested, run)),
  };
}

/** What {@linkcode turnParts} reads: a turn's steps, its live items and its run. */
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

interface OpenToolRef {
  readonly stepIndex: number;
  readonly partIndex: number;
  readonly stepKey: string;
  readonly baseTool: ToolPart;
}

interface CachedTextLikeStep {
  readonly kind: "text-like";
  readonly at: number;
  readonly createdAt: number;
  readonly endedAt: number | undefined;
  savedKey: string | undefined;
  wholeText: string | undefined;
  part: TurnPart;
}

interface CachedToolStep {
  readonly kind: "tool";
  readonly at: number;
  readonly createdAt: number;
  readonly endedAt: number | undefined;
  readonly call: ToolCall;
  readonly done: boolean;
  readonly runSensitive: boolean;
  run: RunState;
  part: ToolPart;
  canvasView: CanvasView | undefined;
  canvasPart: TurnPart | undefined;
}

type CachedStepEntry = CachedTextLikeStep | CachedToolStep;

interface SettledStepsCache {
  readonly answer: IdEntry | undefined;
  readonly run: RunState;
  readonly canvases: ReadonlyMap<string, CanvasView> | undefined;
  readonly canvasesSize: number;
  readonly turn: IdEntry | undefined;
  readonly whole: ReadonlyMap<string, string> | undefined;
  readonly wholeSize: number;
  readonly parts: readonly TurnPart[];
  readonly lastAt: number;
  readonly openTools: readonly OpenToolRef[];
  savedKeys: ReadonlySet<string> | undefined;
}

const EMPTY_PARTS: readonly TurnPart[] = [];
const EMPTY_OPEN_TOOLS: readonly OpenToolRef[] = [];
const stepConversionCache = new WeakMap<ChatsStep, CachedStepEntry>();
const settledStepsCache = new WeakMap<readonly ChatsStep[], SettledStepsCache>();

function toolPart(
  step: ChatsStep,
  entry: Pick<CachedToolStep, "at" | "endedAt" | "call" | "done">,
  run: RunState,
): ToolPart {
  return {
    id: step.key,
    at: entry.at,
    endedAt: entry.done ? entry.endedAt : undefined,
    kind: "tool",
    elided: (step.clipped ?? 0) > 0,
    entry: step.entry,
    ...(step.result === undefined ? {} : { result: step.result }),
    ...(step.calls === undefined
      ? {}
      : {
          calls: step.calls.map((nested) => nestedPart(nested, run)),
          moreCalls: step.more_calls ?? 0,
        }),
    ...(entry.done ? endedState(entry.call, step, run) : openState(entry.call, run)),
  };
}

function resolveCanvasPart(
  step: ChatsStep,
  entry: CachedToolStep,
  canvases: ReadonlyMap<string, CanvasView> | undefined,
  canvasesSize: number,
): TurnPart | undefined {
  if (canvases === undefined || canvasesSize === 0) return undefined;
  const callId = step.key.startsWith("call:") ? step.key.slice(5) : step.key;
  const drawn = canvases.get(callId);
  if (drawn === undefined) return undefined;
  if (entry.canvasView === drawn && entry.canvasPart !== undefined) return entry.canvasPart;
  const part: TurnPart = {
    id: `canvas:${drawn.canvas}`,
    at: entry.at,
    endedAt: entry.endedAt,
    kind: "canvas",
    canvas: drawn,
  };
  entry.canvasView = drawn;
  entry.canvasPart = part;
  return part;
}

/** The turn's steps, then its unsaved live thinking, text and calls, as parts in order. */
export function turnParts({
  steps,
  live,
  answer,
  run,
  canvases,
  turn,
  whole,
}: TurnWork): readonly TurnPart[] {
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
  let baseParts: readonly TurnPart[];
  let lastAt: number;
  let openTools: readonly OpenToolRef[];
  let cacheEntry: SettledStepsCache | undefined;

  if (steps.length === 0) {
    baseParts = EMPTY_PARTS;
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
    baseParts = cached.parts;
    lastAt = cached.lastAt;
    openTools = cached.openTools;
    cacheEntry = cached;
  } else {
    const built: TurnPart[] = [];
    const nextOpenTools: OpenToolRef[] = [];
    lastAt = 0;

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (step === undefined) continue;

      if (step.kind === "text" && step.entry === answer) {
        lastAt = parseTimestampMs(step.created_at);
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
              existing.part = {
                id: step.key,
                key: savedKey,
                at: existing.at,
                endedAt: existing.endedAt,
                live: false,
                kind: step.kind,
                markdown: wholeText ?? step.text ?? "",
              };
            }
            built.push(existing.part);
          } else {
            const at = parseTimestampMs(step.started_at ?? step.created_at);
            const createdAt = parseTimestampMs(step.created_at);
            const endedAt =
              step.ended_at === undefined ? undefined : parseTimestampMs(step.ended_at);
            lastAt = createdAt;
            const part: TurnPart = {
              id: step.key,
              key: savedKey,
              at,
              endedAt,
              live: false,
              kind: step.kind,
              markdown: wholeText ?? step.text ?? "",
            };
            stepConversionCache.set(step, {
              kind: "text-like",
              at,
              createdAt,
              endedAt,
              savedKey,
              wholeText,
              part,
            });
            built.push(part);
          }
          break;
        }
        case "tool": {
          let entry = existing?.kind === "tool" ? existing : undefined;
          if (entry === undefined) {
            const done = step.result !== undefined || step.outcome !== undefined;
            const called = actionCall(step.name ?? "", step.input, step.label);
            const facts = {
              at: parseTimestampMs(step.started_at ?? step.created_at),
              endedAt: step.ended_at === undefined ? undefined : parseTimestampMs(step.ended_at),
              call: {
                name: called.name,
                args: called.input ?? null,
                class: toolClassFor(step, called),
              },
              done,
            };
            entry = {
              kind: "tool",
              ...facts,
              createdAt: parseTimestampMs(step.created_at),
              runSensitive: !done || step.outcome === "unknown" || step.calls !== undefined,
              run,
              part: toolPart(step, facts, run),
              canvasView: undefined,
              canvasPart: undefined,
            };
            stepConversionCache.set(step, entry);
          } else if (entry.runSensitive && entry.run !== run) {
            entry.run = run;
            entry.part = toolPart(step, entry, run);
          }
          lastAt = entry.createdAt;
          if (!entry.done) {
            nextOpenTools.push({
              stepIndex: i,
              partIndex: built.length,
              stepKey: step.key,
              baseTool: entry.part,
            });
          }
          built.push(entry.part);
          const canvasPart = resolveCanvasPart(step, entry, canvases, canvasesSize);
          if (canvasPart !== undefined) built.push(canvasPart);
          break;
        }
      }
    }

    baseParts = built;
    openTools = nextOpenTools.length === 0 ? EMPTY_OPEN_TOOLS : nextOpenTools;
    cacheEntry = {
      answer,
      run,
      canvases,
      canvasesSize,
      turn,
      whole,
      wholeSize,
      parts: built,
      lastAt,
      openTools,
      savedKeys: undefined,
    };
    settledStepsCache.set(steps, cacheEntry);
  }

  if (live.length === 0) return baseParts;

  const parts = baseParts.slice();

  if (progress !== undefined && openTools.length > 0) {
    for (let i = 0; i < openTools.length; i++) {
      const open = openTools[i];
      if (open === undefined) continue;
      const text = progress.get(open.stepKey);
      if (text !== undefined) {
        parts[open.partIndex] = {
          ...open.baseTool,
          output: text,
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
    parts.push({
      id: item.id,
      key: keys.live(item.kind, nth),
      at: lastAt,
      live: true,
      kind: item.kind,
      markdown: item.text,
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
      parts.push({
        id: key,
        at: lastAt,
        kind: "tool",
        name: called.name,
        args: called.input ?? null,
        class: toolClassFor(item, called),
        phase: "running",
        output: item.text,
        images: NONE,
        edits: NONE,
      });
    }
  }

  return parts;
}
