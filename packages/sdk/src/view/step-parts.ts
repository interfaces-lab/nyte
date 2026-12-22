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
  StoreFailure,
  StoreFile,
} from "../server/client.ts";
import { parseTimestampMs } from "./format.ts";
import { partKeys } from "./part-keys.ts";
import { namedTool } from "./tool-words.ts";
import type { ToolVerbs } from "./tool-words.ts";

export type DelegateRole = "task" | "create" | "send" | "await" | "read" | "stop";

export type ToolClass =
  | {
      readonly kind: "pending";
      readonly tool: "read" | "edit" | "search" | "shell";
    }
  | { readonly kind: "read"; readonly path: string }
  | { readonly kind: "list"; readonly path: string }
  | { readonly kind: "edit"; readonly path: string }
  | {
      readonly kind: "search";
      readonly query: string;
      readonly path?: string;
      readonly files: boolean;
    }
  | {
      readonly kind: "shell";
      readonly command: string;
      readonly description?: string;
    }
  | {
      readonly kind: "delegate";
      readonly role: DelegateRole;
      readonly title: string | null;
      readonly child: IdChat | null;
    }
  | { readonly kind: "script" }
  | {
      readonly kind: "mcp";
      readonly server: string;
      readonly title: string;
    }
  | {
      readonly kind: "custom";
      readonly name: string;
      readonly verbs?: ToolVerbs;
      readonly detail?: string;
    };

export type ToolPhase = "running" | "ok" | "failed" | "stopped" | "interrupted";

export type FailureClass = StoreFailure;

export interface Failure {
  readonly class: FailureClass;
  readonly message: string;
  readonly resetsAt?: number;
}

interface PartBase {
  readonly id: string;
  readonly key?: string;
  readonly at: number;
  readonly endedAt?: number;
  readonly step?: ChatsStep;
}

export interface ToolPart extends PartBase {
  readonly kind: "tool";
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>> | null;
  readonly class: ToolClass;
  readonly phase: ToolPhase;
  readonly output: string;
  readonly images: readonly StoreFile[];
  readonly edits: readonly ChatsEditView[];
  readonly calls?: readonly ToolPart[];
}

interface ProseBase extends PartBase {
  readonly live: boolean;
  readonly markdown: string;
}

export type TextPart = ProseBase & { readonly kind: "text" };

export type ThinkingPart = ProseBase & { readonly kind: "thinking" };

export type CompactionPart = ProseBase & { readonly kind: "compaction" };

export type CanvasPart = PartBase & { readonly kind: "canvas" } & (
    | { readonly canvas: CanvasView; readonly draft?: undefined }
    | { readonly canvas?: undefined; readonly draft: CanvasDraftView }
  );

const UNSUPPORTED: Omit<ToolPart, "id" | "at"> = {
  kind: "tool",
  name: "",
  args: null,
  class: {
    kind: "custom",
    name: "Unsupported",
    verbs: { running: "Unsupported", past: "Unsupported" },
    detail: "Update Nyte to see this step",
  },
  phase: "ok",
  output: "",
  images: [],
  edits: [],
};

function canvasKey(call: string): string {
  return `canvas:call:${call}`;
}

export type TurnPart = ToolPart | TextPart | ThinkingPart | CompactionPart | CanvasPart;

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
  for (const key of keys) {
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
  if (
    input === undefined &&
    (kind === "read" || kind === "edit" || kind === "search" || kind === "shell")
  ) {
    return { kind: "pending", tool: kind };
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

export function toolClass(
  step: Pick<ChatsStep, "name" | "label" | "tool" | "input" | "edits" | "child">,
): ToolClass {
  return toolClassFor(step, actionCall(step.name ?? "", step.input, step.label));
}

export type RunState = "running" | "completed" | "stopped" | "failed";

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

export interface TurnWork {
  readonly steps: readonly ChatsStep[];
  readonly live: readonly ChatsLiveItem[];
  readonly answer: IdEntry | undefined;
  readonly run: RunState;
  readonly canvases?: ReadonlyMap<string, CanvasView>;
  readonly drafts?: ReadonlyMap<string, CanvasDraftView>;
  readonly turn?: IdEntry;
  readonly whole?: ReadonlyMap<string, string>;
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
  readonly turn: IdEntry | undefined;
  readonly whole: ReadonlyMap<string, string> | undefined;
  readonly parts: readonly TurnPart[];
  readonly lastAt: number;
}

const EMPTY_PARTS: readonly TurnPart[] = [];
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
): TurnPart | undefined {
  const callId = step.key.startsWith("call:") ? step.key.slice(5) : step.key;
  const drawn = canvases?.get(callId);
  if (drawn === undefined) return undefined;
  if (entry.canvasView === drawn && entry.canvasPart !== undefined) return entry.canvasPart;
  const part: TurnPart = {
    id: `canvas:${drawn.canvas}:${String(drawn.version)}`,
    key: canvasKey(callId),
    at: entry.at,
    endedAt: entry.endedAt,
    kind: "canvas",
    canvas: drawn,
  };
  entry.canvasView = drawn;
  entry.canvasPart = part;
  return part;
}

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
  const cached = settledStepsCache.get(steps);
  let baseParts: readonly TurnPart[];
  let lastAt: number;

  if (steps.length === 0) {
    baseParts = EMPTY_PARTS;
    lastAt = 0;
  } else if (
    cached !== undefined &&
    cached.answer === answer &&
    cached.run === run &&
    cached.canvases === canvases &&
    cached.turn === turn &&
    cached.whole === whole
  ) {
    baseParts = cached.parts;
    lastAt = cached.lastAt;
  } else {
    const built: TurnPart[] = [];
    lastAt = 0;

    for (const step of steps) {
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
          const wholeText = whole?.get(step.key);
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
          built.push(entry.part);
          const canvasPart = resolveCanvasPart(step, entry, canvases);
          if (canvasPart !== undefined) built.push(canvasPart);
          break;
        }
        default:
          lastAt = parseTimestampMs(step.created_at);
          built.push({ ...UNSUPPORTED, id: step.key, at: lastAt, endedAt: lastAt });
      }
    }

    baseParts = built;
    settledStepsCache.set(steps, {
      answer,
      run,
      canvases,
      turn,
      whole,
      parts: built,
      lastAt,
    });
  }

  if (live.length === 0) return withDrafts(baseParts, drafts, canvases, lastAt);

  const tools = new Map<string, ChatsLiveItem>(
    live.flatMap((item) => (item.kind === "tool" ? [[`call:${item.id}`, item] as const] : [])),
  );
  const parts = baseParts.map((part): TurnPart => {
    const item = tools.get(part.id);
    if (part.kind !== "tool" || item === undefined) return part;
    tools.delete(part.id);
    const ended = part.step?.result !== undefined || part.step?.outcome !== undefined;

    return ended ? part : { ...part, output: item.text };
  });

  let streamedText = 0;
  let streamedThinking = 0;

  for (const item of live) {
    if (item.kind !== "thinking" && item.kind !== "text") continue;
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

  for (const [key, item] of tools) {
    if (item.name === undefined) continue;
    const called = actionCall(item.name, item.input, item.label);
    parts.push({
      id: key,
      at: lastAt,
      kind: "tool",
      name: called.name,
      args: called.input ?? null,
      class: toolClassFor(item, called),
      calls: item.calls?.map((nested) => nestedPart(nested, run)),
      phase: "running",
      output: item.text,
      images: NONE,
      edits: NONE,
    });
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
  if (drafts === undefined) return parts;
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
        draft,
      };
      draftParts.set(draft, part);
    }
    const list = shown ?? parts;
    const called = `call:${draft.call}`;
    const after = list.findIndex((each) => each.kind === "tool" && each.id === called);
    const call = list[after];
    if (call?.kind === "tool" && call.phase !== "running") continue;
    shown ??= parts.slice();
    shown.splice(after < 0 ? shown.length : after + 1, 0, part);
  }
  return shown ?? parts;
}
