import type {
  CanvasDraftView,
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
 * What a delegate call does with a subagent: start one and wait for its report (`task`), start one
 * in the background (`create`), send it a message, wait on it, read its chat, or stop it.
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
      /** The folder it searched in, when the call named one. */
      readonly path?: string;
      /** It found files by name, not text in them. */
      readonly files: boolean;
    }
  | {
      readonly kind: "shell";
      readonly command: string;
      /** What the agent said the command does, when it said. */
      readonly description?: string;
    }
  | {
      readonly kind: "delegate";
      readonly role: DelegateRole;
      /** The subagent's title as its chat's row shows it, or null when the call gave none. */
      readonly title: string | null;
      /** The subagent's chat, or null until the server names it. */
      readonly child: IdChat | null;
    }
  | { readonly kind: "script" }
  | {
      readonly kind: "mcp";
      /** The MCP server the tool belongs to. */
      readonly server: string;
      /** The tool's title, or its name when the server gave no title. */
      readonly title: string;
    }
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
   * Set on a text or thinking part, whose `id` changes when its streamed text is saved, and on a
   * canvas, whose draft gives way to its version: the key it keeps through that. Read it with
   * {@linkcode partKey}.
   */
  readonly key?: string;
  readonly at: number;
  /** When its step ended, once it did and said so. */
  readonly endedAt?: number;
  /**
   * The saved step it was read from, with the entry, result and clipped length its cards read.
   * A part still streaming, a call a script made and a canvas have none.
   */
  readonly step?: ChatsStep;
}

/**
 * A tool call in a turn: the Nyte tool it reads as, how far it got, what it gave back, and the
 * calls it made inside its own.
 */
export interface ToolPart extends PartBase {
  readonly kind: "tool";
  /** The tool's name. A browser call is named by its action, such as `browser_open`. */
  readonly name: string;
  /** The call's input, or null when the step doesn't carry it. */
  readonly args: Readonly<Record<string, unknown>> | null;
  readonly class: ToolClass;
  readonly phase: ToolPhase;
  /** What it printed so far while it runs; once it ended, its result's text or why it failed. */
  readonly output: string;
  /** The images it returned, which `/api/attachments` serves by their paths. */
  readonly images: readonly StoreFile[];
  /** The changes it made to files. */
  readonly edits: readonly ChatsEditView[];
  /** The calls the tool made inside its own, such as a script's; its step counts the rest. */
  readonly calls?: readonly ToolPart[];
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

/**
 * A canvas at the call that drew it, right after that call: the version the call drew, or, while
 * the call runs, the draft streaming in. A draft gives way to its version under the same key.
 */
export type CanvasPart = PartBase & { readonly kind: "canvas"; readonly call: string } & (
    | { readonly canvas: CanvasView; readonly draft?: undefined }
    | { readonly canvas?: undefined; readonly draft: CanvasDraftView }
  );

function canvasKey(call: string): string {
  return `canvas:call:${call}`;
}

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
 * The class of a tool step, read from the server's `tool.kind`, the tool's name and its input.
 *
 * - An agent harness's call arrives as the Nyte tool it stands for, so it reads as Nyte's own.
 * - A browser call reads as its action, such as `browser_open`.
 * - A `list` with no path lists the chat's folder.
 * - A delegate is titled as the server titles its chat, by its `title` or its task's first line
 *   cut to 60 characters, so a card and the chat's row agree.
 * - An MCP tool reads as its title in its server, from its extension or from its
 *   `mcp__<server>__<tool>` name.
 * - A tool with words of its own reads by them. One without reads as the title its extension gave
 *   it.
 * - A step the server can't classify, such as an engine's own tool that no extension presents,
 *   falls back to its name and reads as "Ran <name>".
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
 * A run's failure, with the class its engine gave it, or undefined when the run didn't fail. A
 * failed run without a class is classed from the words of its error. A chat's row carries its
 * newest run's failure, so pass the row to read it the same way.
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
  /** The state of the turn's run, which decides whether a call with no result still runs. */
  readonly run: RunState;
  /** The chat's canvases by the call that first drew each; each shows right after its call. */
  readonly canvases?: ReadonlyMap<string, CanvasView>;
  /**
   * The canvases streaming in at calls that haven't finished, by call. Each shows right after its
   * call, or after the live parts before the call is saved, until its version is listed.
   */
  readonly drafts?: ReadonlyMap<string, CanvasDraftView>;
  /** The turn the steps are of, which keys the parts of its first message apart from other turns'. */
  readonly turn?: IdEntry;
  /** The texts read whole for steps the server sent cut short, by step key. */
  readonly whole?: ReadonlyMap<string, string>;
}

interface OpenToolRef {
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
  part: TurnPart | undefined;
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
    step,
    ...(step.calls === undefined
      ? {}
      : { calls: step.calls.map((nested) => nestedPart(nested, run)) }),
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
    id: `canvas:${drawn.canvas}:${String(drawn.version)}`,
    key: canvasKey(callId),
    at: entry.at,
    endedAt: entry.endedAt,
    kind: "canvas",
    call: callId,
    canvas: drawn,
  };
  entry.canvasView = drawn;
  entry.canvasPart = part;
  return part;
}

/**
 * Reads a turn's steps, then its live thinking, text and calls not yet saved, as the parts the
 * transcript lays out, in order. Each step shows once. A call with no result runs while the run
 * does, and is stopped or interrupted once the run ends without it. An open call shows its live
 * progress as its output. A canvas follows the call that first drew it, and the answer's text is
 * left out for the reply.
 *
 * The parts read from `steps` are cached by that array, so calling it again with the same steps,
 * as a stream of live items does, rebuilds only the live parts. Pass a new array when the steps
 * change.
 */
export function turnParts({
  steps,
  live,
  answer,
  run,
  canvases,
  drafts,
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
          let entry = existing?.kind === "text-like" ? existing : undefined;
          if (entry === undefined) {
            entry = {
              kind: "text-like",
              at: parseTimestampMs(step.started_at ?? step.created_at),
              createdAt: parseTimestampMs(step.created_at),
              endedAt: step.ended_at === undefined ? undefined : parseTimestampMs(step.ended_at),
              savedKey,
              wholeText,
              part: undefined,
            };
            stepConversionCache.set(step, entry);
          }
          let part = entry.part;
          if (part === undefined || entry.savedKey !== savedKey || entry.wholeText !== wholeText) {
            const fresh: TurnPart = {
              id: step.key,
              key: savedKey,
              at: entry.at,
              endedAt: entry.endedAt,
              step,
              live: false,
              kind: step.kind,
              markdown: wholeText ?? step.text ?? "",
            };
            entry.savedKey = savedKey;
            entry.wholeText = wholeText;
            entry.part = fresh;
            part = fresh;
          }
          lastAt = entry.createdAt;
          built.push(part);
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

  if (live.length === 0) return withDrafts(baseParts, drafts, canvases, lastAt);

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

  return withDrafts(parts, drafts, canvases, lastAt);
}

const draftParts = new WeakMap<CanvasDraftView, TurnPart>();

function withDrafts(
  parts: readonly TurnPart[],
  drafts: ReadonlyMap<string, CanvasDraftView> | undefined,
  canvases: ReadonlyMap<string, CanvasView> | undefined,
  at: number,
): readonly TurnPart[] {
  if (drafts === undefined || drafts.size === 0) return parts;
  let shown: TurnPart[] | undefined;
  for (const draft of drafts.values()) {
    if (canvases?.has(draft.call) === true) continue;
    let part = draftParts.get(draft);
    if (part === undefined) {
      part = {
        id: `canvas:draft:${draft.call}`,
        key: canvasKey(draft.call),
        at,
        kind: "canvas",
        call: draft.call,
        draft,
      };
      draftParts.set(draft, part);
    }
    const called = `call:${draft.call}`;
    const after = (shown ?? parts).findIndex((each) => each.kind === "tool" && each.id === called);
    const call = after < 0 ? undefined : (shown ?? parts)[after];
    if (call?.kind === "tool" && call.phase !== "running") continue;
    shown ??= parts.slice();
    if (after < 0) shown.push(part);
    else shown.splice(after + 1, 0, part);
  }
  return shown ?? parts;
}
