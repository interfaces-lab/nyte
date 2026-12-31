import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  ActivityQuestion,
  ApiJSONObject,
  ChatsOutcome,
  ChatsWrite,
} from "@nyte-ai/sdk/server";
import type { AgentCall, AgentToolResult, AgentWriter } from "../agents/writer.ts";
import type { TurnSink } from "../harness/harness.ts";
import { nonEmpty, records } from "../read.ts";
import type { AcpAgent } from "./agents.ts";
import type {
  PlanEntry,
  SessionUpdate,
  SubagentUpdate,
  TerminalExit,
  ToolCall,
  ToolContent,
} from "./protocol.ts";

/** The maximum number of characters carried into a terminal result. */
export const TERMINAL_OUTPUT_LIMIT = 2 << 20;

/** Applies one turn's updates and holds answered questions until the agent confirms them. */
export interface TurnUpdateTracker {
  handleUpdate(update: SessionUpdate): void;
  recordQuestion(
    toolCallId: string | undefined,
    questions: readonly ActivityQuestion[],
    answers: readonly (readonly string[])[] | undefined,
  ): void;
  flushAnswers(): void;
  hasActiveWork(): boolean;
}

interface ActiveToolCall {
  readonly name: string;
  kind?: string;
  input: ApiJSONObject;
  locations: readonly string[];
  content: readonly ToolContent[];
  rawOutput?: unknown;
  streamedOutput: string;
}

interface Terminal {
  state: "running" | "exited" | "released";
  standalone?: string;
  command: string;
  output: string;
  printed: number;
  streamed: number;
}

type Subagent = { kind: "running"; id: string; title: string } | { kind: "ended" };

type Update<Kind extends SessionUpdate["type"]> = Extract<SessionUpdate, { type: Kind }>;

const outcomes = new Map<string, ChatsOutcome>([
  ["completed", "ok"],
  ["failed", "error"],
  ["cancelled", "stopped"],
]);

/** Tracks ACP calls, messages and terminal output until a turn completes. */
export function createTurnUpdateTracker(agent: AcpAgent, sink: TurnSink): TurnUpdateTracker {
  const { writer } = sink;
  const writeMessage = messageStream(writer);
  const activeCalls = new Map<string, ActiveToolCall>();
  const pendingAnswers = new Map<string, AgentToolResult>();
  const completedCalls = new Set<string>();
  const terminals = new Map<string, Terminal>();
  const links = new Map<string, string>();
  const plans = new Map<string, readonly PlanEntry[]>();
  const compactions = new Map<string, string>();
  const subagents = new Map<string, Subagent>();

  function finish(id: string, result: AgentToolResult) {
    pendingAnswers.delete(id);
    activeCalls.delete(id);
    completedCalls.add(id);
    writer.toolResult(id, result);
  }

  function flushAnswers() {
    for (const [id, result] of pendingAnswers) finish(id, result);
  }

  function handleTool(call: ToolCall) {
    const { id, status } = call;
    if (completedCalls.has(id)) return;
    const outcome = outcomes.get(status ?? "");
    const answer = pendingAnswers.get(id);
    if (answer && !outcome) return;
    if (answer && outcome === "ok") return finish(id, answer);
    const active: ActiveToolCall = activeCalls.get(id) ?? {
      name: call.name ?? agent.extractToolName?.(call) ?? call.kind ?? "tool",
      input: {},
      locations: [],
      content: [],
      streamedOutput: "",
    };
    active.kind = call.kind ?? active.kind;
    active.input = call.rawInput ?? active.input;
    active.content = call.content ?? active.content;
    active.locations = call.locations ?? active.locations;
    if (call.rawOutput !== undefined) active.rawOutput = call.rawOutput;
    activeCalls.set(id, active);
    writer.tool({ id, ...nyteCall(agent, active) });
    const text = streamContent(id, active, call.content);
    if (!outcome) return;
    const edits: ChatsWrite[] = [];
    const output: string[] = [];
    for (const item of active.content) {
      if (item.type === "diff") {
        edits.push({ path: item.path, old_text: item.oldText, new_text: item.newText });
      }
      if (item.type === "terminal" && !text) {
        const value = terminals.get(item.terminalId)?.output;
        if (value) output.push(terminalTail(value));
      }
    }
    finish(id, {
      text: formatToolResultText(text || output.join("\n"), active.rawOutput, edits),
      outcome,
      edits,
    });
    for (const item of active.content) {
      if (item.type === "terminal") releaseTerminal(item.terminalId);
    }
  }

  function streamContent(
    id: string,
    active: ActiveToolCall,
    changes: readonly ToolContent[] = [],
  ): string {
    for (const item of changes) {
      if (item.type !== "terminal" || links.get(item.terminalId) === id) continue;
      links.set(item.terminalId, id);
      const terminal = terminals.get(item.terminalId);
      if (terminal?.output && !terminal.standalone) {
        writer.toolOutput(id, terminalTail(terminal.output));
        terminal.streamed = terminal.printed;
      }
    }
    const text = active.content
      .flatMap((item) => (item.type === "text" ? [item.text] : []))
      .join("\n");
    if (text !== active.streamedOutput && text.startsWith(active.streamedOutput)) {
      writer.toolOutput(id, text.slice(active.streamedOutput.length));
      active.streamedOutput = text;
    }
    return text;
  }

  function releaseTerminal(id: string) {
    const terminal = terminals.get(id);
    const link = links.get(id);
    if (terminal?.state !== "exited" || (link !== undefined && activeCalls.has(link))) return;
    terminal.state = "released";
    terminal.output = "";
  }

  function handleTerminal(update: Update<"terminal" | "terminal_output">) {
    if (update.type === "terminal_output" && !update.data) return;
    const snapshot = update.type === "terminal" ? update.terminal : undefined;
    const id = update.type === "terminal" ? update.terminal.terminalId : update.terminalId;
    const current: Terminal = terminals.get(id) ?? {
      state: "running",
      command: id,
      output: "",
      printed: 0,
      streamed: 0,
    };
    terminals.set(id, current);
    current.command = snapshot?.command ?? current.command;
    const link = links.get(id);
    const running = current.state === "running";
    const show = !!snapshot?.exit || activeCalls.size === pendingAnswers.size;
    if (!link && running && (current.standalone ? snapshot?.command !== undefined : show)) {
      current.standalone = `terminal_${id}`;
      writer.tool({ id: current.standalone, name: "shell", input: { command: current.command } });
      if (current.output && !current.streamed) {
        writer.toolOutput(current.standalone, terminalTail(current.output));
        current.streamed = current.printed;
      }
    }
    const target = running ? (current.standalone ?? link) : undefined;
    if (update.type === "terminal_output") {
      if (current.state === "released") return;
      current.output += update.data;
      current.printed += update.data.length;
      if (current.output.length > 2 * TERMINAL_OUTPUT_LIMIT) {
        current.output = terminalTail(current.output);
      }
      if (target) {
        writer.toolOutput(target, update.data);
        current.streamed = current.printed;
      }
      return;
    }
    const { output, exit } = update.terminal;
    if (output !== undefined && current.state !== "released") {
      if (target && extendsStreamed(current, output)) {
        writer.toolOutput(target, output.slice(current.streamed));
        current.streamed = output.length;
      }
      current.output = terminalTail(output);
      current.printed = output.length;
    }
    const failed = exit && ((exit.code ?? 0) !== 0 || exit.signal !== undefined);
    const msg = exit ? formatTerminalExit(exit) : "Running in agent terminal.";
    sink.reportJob(id, {
      title: current.command,
      state: !exit ? "working" : failed ? "error" : "done",
      msg,
    });
    if (!exit || !running) return;
    current.state = "exited";
    if (current.standalone) {
      writer.toolResult(current.standalone, {
        text: terminalTail(current.output) || msg,
        outcome: failed ? "error" : "ok",
      });
    }
    releaseTerminal(id);
  }

  function handlePlan({ planId = "default", entries }: Update<"plan">) {
    if (!entries.length || isDeepStrictEqual(plans.get(planId), entries)) return;
    plans.set(planId, entries);
    const id = `plan_${randomUUID()}`;
    const plan = entries.map(({ content: step, status }) => ({ step, status }));
    writer.tool({ id, name: "update_plan", input: { plan } });
    writer.toolResult(id, { text: formatPlanText(entries), outcome: "ok" });
  }

  function compact(id: string, summary: string) {
    if (!compactions.has(id)) sink.progress(`compaction_${id}`, "compaction", "");
    compactions.set(id, summary);
  }

  function subagent({ sessionId, title, description, status, error }: SubagentUpdate) {
    const previous = subagents.get(sessionId);
    if (previous?.kind === "ended") return;
    const name = title ?? description ?? previous?.title ?? "Subagent";
    const id = previous?.id ?? `subagent_${sessionId}`;
    if (name !== previous?.title) {
      subagents.set(sessionId, { kind: "running", id, title: name });
      writer.tool({ id, name: "delegate", input: { title: name } });
    }
    const outcome = outcomes.get(status ?? "");
    if (!outcome) return;
    subagents.set(sessionId, { kind: "ended" });
    writer.toolResult(id, { text: error ?? "", outcome });
  }

  return {
    handleUpdate(update) {
      switch (update.type) {
        case "text":
        case "thinking":
        case "message":
          flushAnswers();
          return writeMessage(update);
        case "tool":
          return handleTool(update.call);
        case "tool_chunk": {
          const active = activeCalls.get(update.id);
          if (!active) return;
          active.content = appendToolContent(active.content, update.content);
          streamContent(update.id, active, update.content);
          return;
        }
        case "plan":
          return handlePlan(update);
        case "plan_removed":
          plans.delete(update.planId);
          return;
        case "terminal":
        case "terminal_output":
          return handleTerminal(update);
        case "compaction_chunk":
          return compact(
            update.compactionId,
            (compactions.get(update.compactionId) ?? "") + update.text,
          );
        case "compaction": {
          const { compactionId: id, status, summary } = update.compaction;
          const text = summary || compactions.get(id) || "";
          if (status === "in_progress") return compact(id, text);
          compactions.delete(id);
          if (status === "completed" && text.trim()) writer.compact(text);
          return;
        }
        case "subagent":
          return subagent(update.subagent);
        case "session_message": {
          const { sessionId, senderSessionId, recipientSessionId, text } = update.message;
          if (senderSessionId === sessionId || subagents.has(sessionId)) return;
          if (recipientSessionId !== undefined && recipientSessionId !== sessionId) return;
          const title = text.trim().split("\n", 1)[0].trim().slice(0, 60);
          if (title) subagent({ sessionId, title });
          break;
        }
        case "state":
        case "usage":
        case "config":
        case "heartbeat":
          break;
      }
    },

    recordQuestion(toolCallId, questions, answers) {
      const native = questionCall(activeCalls, pendingAnswers, toolCallId, questions);
      const id = native ?? `question_${randomUUID()}`;
      const result: AgentToolResult = {
        text:
          answers === undefined
            ? "The user did not answer."
            : questions
                .map(({ question }, i) => `${question}: ${answers[i]?.join(", ") || "Unanswered"}`)
                .join("\n"),
        outcome: answers === undefined ? "stopped" : "ok",
      };

      writer.tool({ id, name: "question", input: { questions } });
      if (native === undefined) writer.toolResult(id, result);
      else pendingAnswers.set(id, result);
    },

    flushAnswers,

    hasActiveWork: () =>
      activeCalls.size > pendingAnswers.size ||
      compactions.size > 0 ||
      terminals.values().some((terminal) => terminal.state === "running") ||
      subagents.values().some((agent) => agent.kind === "running"),
  };
}

function messageStream(writer: AgentWriter) {
  const channel = () => ({ id: "", text: "", seen: new Set<string>() });
  const streams = { text: channel(), thinking: channel() };
  return (update: Update<"text" | "thinking" | "message">) => {
    const { text, messageId } = update;
    const full = update.type === "message";
    if (full && !text) return;
    const kind = full ? (update.role === "assistant" ? "text" : "thinking") : update.type;
    if (!full) writer[kind](text);
    if (messageId === undefined) return;
    const stream = streams[kind];
    if (stream.id !== messageId) {
      if (stream.seen.has(messageId)) return;
      stream.seen.add(messageId);
      stream.id = messageId;
      stream.text = "";
    }
    if (!full) stream.text += text;
    else if (text !== stream.text && text.startsWith(stream.text)) {
      const delta = text.slice(stream.text.length);
      stream.text = text;
      writer[kind](delta);
    }
  };
}

function questionCall(
  calls: ReadonlyMap<string, ActiveToolCall>,
  pending: ReadonlyMap<string, AgentToolResult>,
  toolCallId: string | undefined,
  questions: readonly ActivityQuestion[],
): string | undefined {
  let match: string | undefined;

  for (const [id, call] of calls) {
    if (pending.has(id) || (call.name !== "ask_question" && call.name !== "question")) continue;
    if (toolCallId !== undefined) {
      if (id === toolCallId) return id;
      continue;
    }
    const asked = records(call.input["questions"]);

    if (
      asked.length === questions.length &&
      asked.every((item, i) => item["question"] === questions[i]?.question)
    ) {
      if (match !== undefined) return undefined;
      match = id;
    }
  }
  return match;
}

function terminalTail(output: string): string {
  return output.slice(-TERMINAL_OUTPUT_LIMIT);
}

function extendsStreamed(active: Terminal, snapshot: string): boolean {
  if (snapshot.length <= active.streamed) return false;
  const start = active.printed - active.output.length;

  return (
    active.streamed <= start ||
    snapshot.slice(start, active.streamed) === active.output.slice(0, active.streamed - start)
  );
}

function appendToolContent(
  existing: readonly ToolContent[],
  incoming: readonly ToolContent[],
): ToolContent[] {
  const next = [...existing];
  for (const item of incoming) {
    if (item.type === "text" && !item.text) continue;
    const tail = next.at(-1);
    if (item.type === "text" && tail?.type === "text") {
      next[next.length - 1] = { type: "text", text: tail.text + item.text };
    } else next.push(item);
  }
  return next;
}

function formatTerminalExit({ code, signal }: TerminalExit): string {
  if (signal !== undefined) return `Exited with signal ${signal}.`;
  return code === undefined ? "Exited." : `Exited with code ${code}.`;
}

const marks: Partial<Record<string, string>> = { completed: "[x]", in_progress: "[~]" };

function formatPlanText(entries: readonly PlanEntry[]): string {
  return `Plan:\n${entries.map((entry) => `${marks[entry.status] ?? "[ ]"} ${entry.content}`).join("\n")}\n`;
}

function formatToolResultText(
  textOutput: string,
  rawOutput: unknown,
  edits: readonly ChatsWrite[],
): string {
  if (textOutput !== "") return textOutput;
  if (typeof rawOutput === "string") return rawOutput;
  if (edits.length > 0) return edits.map((edit) => `Edited ${edit.path}`).join("\n");
  if (rawOutput == null) return "";

  return JSON.stringify(rawOutput);
}

function nyteCall(
  agent: AcpAgent,
  { name, kind, input, locations, content }: ActiveToolCall,
): AgentCall {
  const unwrapped = agent.unwrapTool?.(name, input);
  if (unwrapped) return unwrapped;
  switch (kind) {
    case "read":
    case "edit":
    case "delete":
    case "move": {
      const diff = content.find((item) => item.type === "diff");
      const path = diff?.path ?? locations.at(0) ?? nonEmpty(input["path"]);
      if (path !== undefined) {
        return { name: kind === "read" ? "read" : "edit", input: { ...input, path } };
      }
      break;
    }
    case "execute":
      if (typeof input["command"] === "string") name = "shell";
      break;
    case "search":
      if (nonEmpty(input["pattern"] ?? input["query"])) name = "search";
      break;
    case "fetch":
      if (nonEmpty(input["url"])) name = "web_fetch";
      break;
    default:
      break;
  }
  return { name, input };
}
