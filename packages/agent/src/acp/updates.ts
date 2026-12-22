import { randomUUID } from "node:crypto";
import type { ApiJSONObject, ChatsWrite } from "@nyte-ai/sdk/server";
import type { AgentWriter } from "../agents/writer.ts";
import type { TurnSink } from "../harness/harness.ts";
import { nonEmpty } from "../read.ts";
import type { AcpAgent } from "./agents.ts";
import type {
  CompactionUpdate,
  PlanEntry,
  SessionMessageUpdate,
  SessionUpdate,
  SubagentUpdate,
  TerminalUpdate,
  ToolCall,
  ToolContent,
} from "./protocol.ts";

/** How many characters of a terminal's output are kept, the last ones, as the server's log does. */
export const TERMINAL_OUTPUT_LIMIT = 2 << 20;

interface ActiveToolCall {
  readonly name: string;
  kind: string | undefined;
  input: ApiJSONObject;
  locations: readonly string[];
  content: readonly ToolContent[];
  rawOutput?: unknown;
  streamedOutput: string;
}

interface ActiveTerminal {
  readonly callId: string;
  command: string;
  output: string;
  printed: number;
  streamed: number;
  settled: boolean;
  standaloneEmitted: boolean;
  released: boolean;
}

interface ActiveCompaction {
  summary: string;
  liveShown: boolean;
}

interface ActiveSubagent {
  readonly callId: string;
  title: string;
  settled: boolean;
}

/** Turns an ACP session's updates into a chat's entries and live work, for one run. */
export interface TurnUpdateTracker {
  handleUpdate(update: SessionUpdate): void;
  /** Whether a tool call, terminal, compaction or subagent the agent started is still going. */
  hasActiveWork(): boolean;
}

/**
 * Writes an agent's text and thinking, from chunks and from whole messages, without writing any
 * text twice. A whole message writes only what its chunks didn't. Only the newest message of each
 * kind keeps its text: a message with a new ID replaces the one before, and a late whole copy of
 * that one is dropped.
 */
export function createMessageStream(
  writer: Pick<AgentWriter, "text" | "thinking">,
): (update: SessionUpdate) => void {
  const live = new Map<"text" | "thinking", { readonly id: string; text: string }>();
  const superseded = new Set<string>();

  const trackMessage = (
    kind: "text" | "thinking",
    id: string,
  ): { readonly id: string; text: string } | undefined => {
    if (superseded.has(`${kind}:${id}`)) return undefined;
    const current = live.get(kind);

    if (current?.id === id) return current;
    if (current !== undefined) superseded.add(`${kind}:${current.id}`);
    const next = { id, text: "" };

    live.set(kind, next);

    return next;
  };

  return (update) => {
    if (update.type === "text" || update.type === "thinking") {
      if (update.messageId !== undefined) {
        const stream = trackMessage(update.type, update.messageId);

        if (stream !== undefined) stream.text += update.text;
      }
      if (update.type === "text") writer.text(update.text);
      else writer.thinking(update.text);

      return;
    }

    if (update.type !== "message" || update.text === "") return;
    const stream = trackMessage(
      update.role === "assistant" ? "text" : "thinking",
      update.messageId,
    );

    if (stream === undefined) return;
    const already = stream.text;

    if (update.text === already || !update.text.startsWith(already)) return;
    stream.text = update.text;
    const delta = update.text.slice(already.length);

    if (update.role === "assistant") writer.text(delta);
    else writer.thinking(delta);
  };
}

/**
 * Makes the tracker of one run. It writes the agent's text, and its tool calls, plans, terminals
 * and subagents as tool calls, to the sink's writer. A compaction the agent finishes becomes the
 * chat's summary, and each terminal is also reported as a job.
 */
export function createTurnUpdateTracker(agent: AcpAgent, sink: TurnSink): TurnUpdateTracker {
  const { writer } = sink;
  const writeMessage = createMessageStream(writer);
  const activeCalls = new Map<string, ActiveToolCall>();
  const completedCalls = new Set<string>();
  const terminalLinks = new Map<string, string>();
  const lastPlans = new Map<string, string>();
  const terminals = new Map<string, ActiveTerminal>();
  const compactions = new Map<string, ActiveCompaction>();
  const subagents = new Map<string, ActiveSubagent>();

  const hasActiveTools = (): boolean => activeCalls.size > 0;

  const releaseTerminal = (terminalId: string): void => {
    const active = terminals.get(terminalId);
    const link = terminalLinks.get(terminalId);

    if (active === undefined || !active.settled || (link !== undefined && activeCalls.has(link))) {
      return;
    }
    active.output = "";
    active.released = true;
  };

  const registerTerminalLinks = (toolCallId: string, content: readonly ToolContent[]): void => {
    for (const item of content) {
      if (item.type !== "terminal" || terminalLinks.get(item.terminalId) === toolCallId) continue;
      terminalLinks.set(item.terminalId, toolCallId);
      const existing = terminals.get(item.terminalId);

      if (existing !== undefined && !existing.standaloneEmitted && existing.output !== "") {
        writer.toolOutput(toolCallId, terminalTail(existing.output));
        existing.streamed = existing.printed;
      }
    }
  };

  const streamToolText = (toolCallId: string, active: ActiveToolCall): string => {
    const textOutput = active.content
      .flatMap((item) => (item.type === "text" ? [item.text] : []))
      .join("\n");

    if (textOutput.startsWith(active.streamedOutput) && textOutput !== active.streamedOutput) {
      writer.toolOutput(toolCallId, textOutput.slice(active.streamedOutput.length));
      active.streamedOutput = textOutput;
    }

    return textOutput;
  };

  const handleToolCall = (call: ToolCall): void => {
    if (completedCalls.has(call.id)) return;
    let active = activeCalls.get(call.id);

    if (active === undefined) {
      active = {
        name: call.name ?? agent.extractToolName?.(call) ?? call.kind ?? "tool",
        kind: call.kind,
        input: {},
        locations: [],
        content: [],
        streamedOutput: "",
      };
      activeCalls.set(call.id, active);
    }

    active.kind = call.kind ?? active.kind;
    if (call.rawInput !== undefined) active.input = call.rawInput;
    if (call.locations !== undefined) active.locations = call.locations;
    if (call.content !== undefined) active.content = call.content;
    if (call.rawOutput !== undefined) active.rawOutput = call.rawOutput;
    writer.tool({ id: call.id, ...nyteCall(active) });
    if (call.content !== undefined) registerTerminalLinks(call.id, call.content);

    const textOutput = streamToolText(call.id, active);

    if (call.status !== "completed" && call.status !== "failed" && call.status !== "cancelled") {
      return;
    }
    activeCalls.delete(call.id);
    completedCalls.add(call.id);

    const edits: ChatsWrite[] = active.content.flatMap((item) =>
      item.type === "diff"
        ? [{ path: item.path, old_text: item.oldText, new_text: item.newText }]
        : [],
    );
    const linkedOutput =
      textOutput !== ""
        ? textOutput
        : active.content
            .flatMap((item) => {
              const output =
                item.type === "terminal" ? terminals.get(item.terminalId)?.output : undefined;

              return output === undefined || output === "" ? [] : [terminalTail(output)];
            })
            .join("\n");

    writer.toolResult(call.id, {
      text: formatToolResultText(linkedOutput, active.rawOutput, edits),
      outcome: call.status === "failed" ? "error" : call.status === "cancelled" ? "stopped" : "ok",
      edits,
    });
    for (const item of active.content) {
      if (item.type === "terminal") releaseTerminal(item.terminalId);
    }
  };

  const handleToolChunk = (id: string, content: readonly ToolContent[]): void => {
    const active = activeCalls.get(id);

    if (active === undefined) return;
    active.content = appendToolContent(active.content, content);
    registerTerminalLinks(id, content);
    streamToolText(id, active);
  };

  const handlePlan = (planId: string | undefined, entries: readonly PlanEntry[]): void => {
    if (entries.length === 0) return;
    const key = planId ?? "default";
    const signature = JSON.stringify(entries);

    if (lastPlans.get(key) === signature) return;
    lastPlans.set(key, signature);

    const callId = `plan_${randomUUID()}`;
    const plan = entries.map((entry) => ({ step: entry.content, status: entry.status }));

    writer.tool({ id: callId, name: "update_plan", input: { plan } });
    writer.toolResult(callId, { text: formatPlanText(entries), outcome: "ok" });
  };

  const ensureTerminal = (terminalId: string, command?: string): ActiveTerminal => {
    let active = terminals.get(terminalId);

    if (active === undefined) {
      active = {
        callId: `terminal_${terminalId}`,
        command: command ?? terminalId,
        output: "",
        printed: 0,
        streamed: 0,
        settled: false,
        standaloneEmitted: false,
        released: false,
      };
      terminals.set(terminalId, active);
    } else if (command !== undefined) {
      active.command = command;
    }

    return active;
  };

  const emitStandaloneTerminal = (active: ActiveTerminal, force: boolean): boolean => {
    if (active.standaloneEmitted || active.settled) return false;
    if (!force && hasActiveTools()) return false;
    active.standaloneEmitted = true;
    writer.tool({ id: active.callId, name: "shell", input: { command: active.command } });
    if (active.output !== "" && active.streamed === 0) {
      writer.toolOutput(active.callId, terminalTail(active.output));
      active.streamed = active.printed;
    }

    return true;
  };

  const handleTerminal = (terminal: TerminalUpdate): void => {
    const active = ensureTerminal(terminal.terminalId, terminal.command);

    if (!terminalLinks.has(terminal.terminalId)) {
      const emitted = emitStandaloneTerminal(active, terminal.exit !== undefined);

      if (
        !emitted &&
        active.standaloneEmitted &&
        !active.settled &&
        terminal.command !== undefined
      ) {
        writer.tool({ id: active.callId, name: "shell", input: { command: active.command } });
      }
    }

    if (terminal.output !== undefined && !active.released) {
      const snapshot = terminal.output;
      const targetId = active.standaloneEmitted
        ? active.callId
        : terminalLinks.get(terminal.terminalId);

      if (targetId !== undefined && !active.settled && extendsStreamed(active, snapshot)) {
        writer.toolOutput(targetId, snapshot.slice(active.streamed));
        active.streamed = snapshot.length;
      }
      active.output = terminalTail(snapshot);
      active.printed = snapshot.length;
    }

    if (terminal.exit === undefined) {
      sink.reportJob(terminal.terminalId, {
        state: "working",
        title: active.command,
        msg: "Running in agent terminal.",
      });

      return;
    }

    const failed =
      (terminal.exit.code !== undefined && terminal.exit.code !== 0) ||
      terminal.exit.signal !== undefined;
    const exitSummary = formatTerminalExit(terminal.exit.code, terminal.exit.signal);

    sink.reportJob(terminal.terminalId, {
      state: failed ? "error" : "done",
      title: active.command,
      msg: exitSummary,
    });

    if (active.settled) return;
    active.settled = true;

    if (active.standaloneEmitted) {
      writer.toolResult(active.callId, {
        text: active.output === "" ? exitSummary : terminalTail(active.output),
        outcome: failed ? "error" : "ok",
      });
    }
    releaseTerminal(terminal.terminalId);
  };

  const handleTerminalOutput = (terminalId: string, data: string): void => {
    if (data === "") return;
    const active = ensureTerminal(terminalId);

    if (active.released) return;
    if (!terminalLinks.has(terminalId)) emitStandaloneTerminal(active, false);
    active.output += data;
    active.printed += data.length;
    if (active.output.length > 2 * TERMINAL_OUTPUT_LIMIT) {
      active.output = active.output.slice(-TERMINAL_OUTPUT_LIMIT);
    }
    const targetId = active.standaloneEmitted ? active.callId : terminalLinks.get(terminalId);

    if (targetId !== undefined && !active.settled) {
      writer.toolOutput(targetId, data);
      active.streamed = active.printed;
    }
  };

  const handleCompaction = (compaction: CompactionUpdate): void => {
    let active = compactions.get(compaction.compactionId);

    if (active === undefined) {
      active = { summary: "", liveShown: false };
      compactions.set(compaction.compactionId, active);
    }

    if (compaction.summary !== undefined && compaction.summary !== "") {
      active.summary = compaction.summary;
    }

    switch (compaction.status) {
      case "in_progress":
        if (!active.liveShown) {
          active.liveShown = true;
          sink.progress(`compaction_${compaction.compactionId}`, "compaction", "");
        }
        return;
      case "completed":
        compactions.delete(compaction.compactionId);
        if (active.summary.trim() !== "") writer.compact(active.summary);
        return;
      case "failed":
      case "cancelled":
        compactions.delete(compaction.compactionId);
        return;
      default: {
        const _exhaustive: never = compaction.status;

        return _exhaustive;
      }
    }
  };

  const handleCompactionChunk = (compactionId: string, text: string): void => {
    let active = compactions.get(compactionId);

    if (active === undefined) {
      active = { summary: "", liveShown: true };
      compactions.set(compactionId, active);
      sink.progress(`compaction_${compactionId}`, "compaction", "");
    }
    active.summary += text;
  };

  const handleSubagent = (subagent: SubagentUpdate): void => {
    let active = subagents.get(subagent.sessionId);
    const nextTitle = subagent.title ?? subagent.description ?? active?.title ?? "Subagent";

    if (active === undefined) {
      active = { callId: `subagent_${subagent.sessionId}`, title: nextTitle, settled: false };
      subagents.set(subagent.sessionId, active);
      writer.tool({ id: active.callId, name: "delegate", input: { title: active.title } });
    } else if (!active.settled && nextTitle !== active.title) {
      active.title = nextTitle;
      writer.tool({ id: active.callId, name: "delegate", input: { title: active.title } });
    }

    if (active.settled || subagent.status === undefined || subagent.status === "running") return;
    active.settled = true;
    writer.toolResult(active.callId, {
      text: subagent.error ?? "",
      outcome:
        subagent.status === "failed" ? "error" : subagent.status === "cancelled" ? "stopped" : "ok",
    });
  };

  const handleSessionMessage = (message: SessionMessageUpdate): void => {
    if (
      message.senderSessionId === message.sessionId ||
      (message.recipientSessionId !== undefined && message.recipientSessionId !== message.sessionId)
    ) {
      return;
    }

    const firstLine = message.text.trim().split("\n")[0]?.trim() ?? "";

    if (firstLine === "" || subagents.has(message.sessionId)) return;
    const title = firstLine.slice(0, 60);
    const active: ActiveSubagent = {
      callId: `subagent_${message.sessionId}`,
      title,
      settled: false,
    };

    subagents.set(message.sessionId, active);
    writer.tool({ id: active.callId, name: "delegate", input: { title } });
  };

  return {
    handleUpdate(update) {
      switch (update.type) {
        case "text":
        case "thinking":
        case "message":
          writeMessage(update);
          return;
        case "tool":
          handleToolCall(update.call);
          return;
        case "tool_chunk":
          handleToolChunk(update.id, update.content);
          return;
        case "plan":
          handlePlan(update.planId, update.entries);
          return;
        case "plan_removed":
          lastPlans.delete(update.planId);
          return;
        case "terminal":
          handleTerminal(update.terminal);
          return;
        case "terminal_output":
          handleTerminalOutput(update.terminalId, update.data);
          return;
        case "compaction":
          handleCompaction(update.compaction);
          return;
        case "compaction_chunk":
          handleCompactionChunk(update.compactionId, update.text);
          return;
        case "subagent":
          handleSubagent(update.subagent);
          return;
        case "session_message":
          handleSessionMessage(update.message);
          break;
        case "state":
        case "usage":
        case "config":
        case "heartbeat":
          break;
        default: {
          const _exhaustive: never = update;

          return _exhaustive;
        }
      }
    },

    hasActiveWork: () =>
      hasActiveTools() ||
      compactions.size > 0 ||
      [...terminals.values()].some((terminal) => !terminal.settled) ||
      [...subagents.values()].some((subagent) => !subagent.settled),
  };
}

function terminalTail(output: string): string {
  return output.length > TERMINAL_OUTPUT_LIMIT ? output.slice(-TERMINAL_OUTPUT_LIMIT) : output;
}

function extendsStreamed(active: ActiveTerminal, snapshot: string): boolean {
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
    if (item.type === "text") {
      if (item.text === "") continue;
      const tail = next.at(-1);

      if (tail?.type === "text") {
        next[next.length - 1] = { type: "text", text: tail.text + item.text };
      } else {
        next.push(item);
      }
    } else {
      next.push(item);
    }
  }

  return next;
}

function formatTerminalExit(exitCode: number | undefined, signal: string | undefined): string {
  if (signal !== undefined) return `Exited with signal ${signal}.`;
  if (exitCode !== undefined) return `Exited with code ${String(exitCode)}.`;

  return "Exited.";
}

function formatPlanText(
  entries: readonly { readonly content: string; readonly status: string }[],
): string {
  const marks: Record<string, string> = { completed: "[x]", in_progress: "[~]" };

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

function nyteCall({ name, kind, input, locations, content }: ActiveToolCall): {
  readonly name: string;
  readonly input: ApiJSONObject;
} {
  const diff = content.find((item) => item.type === "diff");
  const file = diff?.path ?? locations[0] ?? nonEmpty(input["path"]);

  switch (kind) {
    case "execute":
      return typeof input["command"] === "string" ? { name: "shell", input } : { name, input };
    case "read":
      return file === undefined
        ? { name, input }
        : { name: "read", input: { ...input, path: file } };
    case "edit":
    case "delete":
    case "move":
      return file === undefined
        ? { name, input }
        : { name: "edit", input: { ...input, path: file } };
    case "search":
      return nonEmpty(input["pattern"] ?? input["query"]) === undefined
        ? { name, input }
        : { name: "search", input };
    case "fetch":
      return nonEmpty(input["url"]) === undefined ? { name, input } : { name: "web_fetch", input };
    default:
      return { name, input };
  }
}
