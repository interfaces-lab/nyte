import { randomUUID } from "node:crypto";
import type { AgentToolResult, AgentWriter } from "../agents/writer.ts";
import { nonEmpty, num, record, str, strings } from "../read.ts";
import type { Json } from "../read.ts";
import {
  buildToolResult,
  extractToolCall,
  OUTCOME_BY_ENDED_AGENT_STATUS,
  findDiffRoots,
  readFileChangeEdits,
} from "./codex-items.ts";
import type { SessionEvents, SubagentChat } from "./harness.ts";

/** One Codex turn, including the patch waiting for its diff. */
export interface ThreadView {
  kind: "prompt" | "summary" | "compact" | "stopped";
  readonly writer: AgentWriter;
  readonly streamed: Map<string, "text" | "thinking" | "summary">;
  readonly diffRoots: readonly string[];
  readonly written: Map<string, string>;
  patch?: { id: string; item: Json };
  turnDiff: string;
}

interface Subagent {
  readonly thread: string;
  readonly parent: string;
  readonly title: string;
  readonly endedTurns: Set<string>;
  readonly chat?: SubagentChat;
  readonly view?: ThreadView;
  state: "running" | "ended" | "reported";
  unnoticedEnds: number;
  turnId?: string;
  said: string;
  saidItemId?: string;
  error?: string;
  finishedAt?: number;
}

type Start =
  | { kind: "spawn"; call: string; model?: string }
  | { kind: "resume" }
  | { kind: "idle" };

type Command = { thread: string; process?: string; title: string } & (
  | { kind: "foreground"; step: "started" | "waiting" | "idle"; output: string }
  | { kind: "background"; step: "waiting" | "idle" }
);

/** Records the folder of the diff before a tool can change it. */
export function threadView(
  writer: AgentWriter,
  cwd: string,
  kind: ThreadView["kind"] = "prompt",
): ThreadView {
  return {
    writer,
    kind,
    streamed: new Map(),
    diffRoots: findDiffRoots(cwd),
    written: new Map(),
    turnDiff: "",
  };
}

const ACTIVITIES = new Map<unknown, readonly [name: string, text: string]>([
  ["started", ["delegate", "Working in the background."]],
  ["interacted", ["send", "Sent."]],
  ["interrupted", ["stop", "Stopped."]],
]);

/** Routes Codex events to their thread and delivers each report when its parent hears it. */
export function trackThreads({
  cwd,
  main,
  events,
  request,
}: {
  readonly cwd: string;
  readonly main: () => string | undefined;
  readonly events: SessionEvents | undefined;
  readonly request: (method: string, params: Json) => Promise<unknown>;
}) {
  const agents = new Map<string, Subagent>();
  const commands = new Map<string, Command>();
  const notices = new Set<Subagent>();
  const unheard = new Set<Subagent>();
  const commandReports: (() => Promise<void>)[] = [];
  const early = new Map<string, [string, Json][]>();
  let mainStep = 0;

  function hear(method: string, sent: Json, shown: ThreadView | undefined) {
    const thread = str(sent.threadId);
    if (thread === undefined) return;
    const agent = agents.get(thread);
    // WARNING: Codex can report a turn before the parent announces the child.
    if (!agent && thread !== main()) {
      if (/delta$/iu.test(method)) return;
      const waiting = early.get(thread) ?? [];
      waiting.push([method, sent]);
      early.set(thread, waiting);
      return;
    }
    const view = agent ? agent.view : shown;
    const reports = shown?.kind === "prompt" ? shown : undefined;
    const id = str(sent.itemId) ?? "";
    const delta = str(sent.delta) ?? "";
    switch (method) {
      case "turn/started":
        if (agent) startTurn(agent, nonEmpty(record(sent.turn)?.id));
        return;
      case "turn/completed":
        return completeTurn(thread, agent, record(sent.turn), view, reports);
      case "error":
        if (agent && sent.willRetry !== true) agent.error = nonEmpty(record(sent.error)?.message);
        return;
      case "item/started": {
        if (!agent && reports) deliver(reports.writer);
        const item = record(sent.item);
        if (item) startItem(thread, item, view);
        return;
      }
      case "item/completed": {
        const item = record(sent.item);
        if (item) completeItem(thread, agent, item, view, shown);
        return;
      }
      case "item/agentMessage/delta":
        if (agent && delta) {
          agent.said = id && agent.saidItemId !== id ? delta : agent.said + delta;
          if (id) agent.saidItemId = id;
        }
        if (id && delta && view?.streamed.get(id) !== "summary") view?.streamed.set(id, "text");
        return view?.writer.text(delta);
      case "item/reasoning/summaryPartAdded":
        if (view?.streamed.get(id) === "summary") view.writer.thinking("\n\n");
        return;
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta": {
        const summary = method === "item/reasoning/summaryTextDelta";
        if (!summary && view?.streamed.get(id) === "summary") return;
        if (id && delta) view?.streamed.set(id, summary ? "summary" : "thinking");
        return view?.writer.thinking(delta);
      }
      case "item/commandExecution/terminalInteraction": {
        const command = commands.get(id);
        if (command?.step === "idle") command.step = "waiting";
        return;
      }
      case "item/commandExecution/outputDelta":
      case "item/fileChange/outputDelta": {
        const command = commands.get(id);
        if (method === "item/commandExecution/outputDelta" && command?.kind === "foreground") {
          command.output += delta;
        }
        return view?.writer.toolOutput(id, delta);
      }
      case "thread/tokenUsage/updated":
        for (const command of commands.values()) {
          if (command.thread === thread && command.step === "started") command.step = "waiting";
        }
        if (!agent) mainStep++;
        if (view) reportUsage(view.writer, record(record(sent.tokenUsage)?.last));
        return;
      case "turn/diff/updated":
        if (!view) return;
        view.turnDiff = str(sent.diff) ?? "";
        return showPatch(view, cwd);
      case "turn/plan/updated": {
        if (!view) return;
        const id = `plan_${randomUUID()}`;
        view.writer.tool({
          id,
          name: "update_plan",
          input: { plan: sent.plan, explanation: sent.explanation },
        });
        view.writer.toolResult(id, { text: "Plan updated", outcome: "ok" });
      }
    }
  }

  function startTurn(agent: Subagent, id: string | undefined) {
    if (id && (agent.turnId === id || agent.endedTurns.has(id))) return;
    if (notices.has(agent)) finish(agent, agent.error, "closed");
    if (agent.state !== "running") {
      if (unheard.delete(agent)) agent.chat?.end({ error: agent.error, told: false });
      const { thread, parent, title } = agent;
      const next = start(thread, parent, title, { kind: "resume" });
      if (!next) return;
      agent = next;
    }
    agent.turnId = id;
  }

  function completeTurn(
    thread: string,
    agent: Subagent | undefined,
    turn: Json | undefined,
    view: ThreadView | undefined,
    reports: ThreadView | undefined,
  ) {
    const id = nonEmpty(turn?.id);
    if (agent && id) {
      if (agent.endedTurns.has(id) || (agent.turnId && agent.turnId !== id)) return;
      agent.endedTurns.add(id);
    }
    if (view) showPatch(view, cwd);
    leaveCommands(thread, view);
    if (!agent) {
      void view?.writer.flush();
      return endTurn();
    }
    if (agent.state !== "running") return;
    if (!notices.has(agent)) agent.unnoticedEnds++;
    const error =
      turn?.status === "completed"
        ? undefined
        : (nonEmpty(record(turn?.error)?.message) ?? agent.error ?? "It was interrupted.");
    finish(agent, error, reports ? "pending" : "closed");
  }

  function startItem(thread: string, item: Json, view: ThreadView | undefined) {
    const tool = extractToolCall(item);
    if (tool) {
      for (const command of commands.values()) {
        if (command.thread === thread && command.step === "waiting") command.step = "idle";
      }
    }
    if (item.phase === "final_answer") leaveCommands(thread, view);
    const id = nonEmpty(item.id);
    if (!id || !tool || (item.type === "collabAgentToolCall" && item.tool === "spawnAgent")) return;
    if (item.type === "commandExecution") {
      const line = str(item.command) ?? "";
      commands.set(id, {
        thread,
        process: nonEmpty(item.processId),
        title: /^\S*\/(?:ba|z)?sh -lc '(.*)'$/su.exec(line)?.[1] ?? line,
        kind: "foreground",
        step: "started",
        output: "",
      });
    }
    view?.writer.tool({ id, ...tool });
  }

  function completeItem(
    thread: string,
    agent: Subagent | undefined,
    item: Json,
    view: ThreadView | undefined,
    shown: ThreadView | undefined,
  ) {
    const id = nonEmpty(item.id);
    const type = item.type;
    if (type === "agentMessage" && agent) {
      agent.said = nonEmpty(item.text) ?? agent.said;
      agent.saidItemId = id ?? agent.saidItemId;
    }
    if (type === "collabAgentToolCall" && item.tool === "wait") {
      return waited(thread, item, view?.kind === "prompt" ? view : undefined);
    }
    if (!id) return;
    if (
      type === "subAgentActivity" ||
      (type === "collabAgentToolCall" && item.tool === "spawnAgent")
    ) {
      if (type === "subAgentActivity") activity(thread, id, item, view?.writer);
      else spawn(thread, id, item, view?.writer);
      for (const [child, waiting] of early) {
        if (!agents.has(child)) continue;
        early.delete(child);
        for (const [before, told] of waiting) hear(before, told, shown);
      }
      return;
    }
    if (type === "commandExecution") {
      const command = commands.get(id);
      const result = buildToolResult(item);
      if (command) {
        commands.delete(id);
        endCommand(id, command, result, num(item.exitCode), view?.writer);
        if (command.kind === "background") return;
      }
      if (view) showResult(view.writer, id, item, result);
      return;
    }
    if (!view) return;
    if (type === "agentMessage" || type === "reasoning") {
      if (view.streamed.has(id)) return;
      if (type === "agentMessage") view.writer.text(str(item.text) ?? "");
      else view.writer.thinking(strings(item.summary).join("\n\n"));
    } else if (type === "fileChange" && item.status === "completed") {
      showPatch(view, cwd);
      view.patch = { id, item };
    } else showResult(view.writer, id, item);
  }

  function start(thread: string, parent: string, title: string, source: Start) {
    if (thread === main()) return;
    const previous = agents.get(thread);
    if (source.kind === "spawn" && (previous?.state === "running" || previous?.chat)) return;
    const chat =
      source.kind === "idle"
        ? undefined
        : events?.subagent(thread, {
            parent: parent === main() ? undefined : parent,
            call: source.kind === "spawn" ? source.call : "",
            model: source.kind === "spawn" ? source.model : undefined,
            title,
            task: title,
            background: true,
          });
    const agent: Subagent = {
      thread,
      parent,
      title,
      chat,
      view: chat && threadView(chat.writer, cwd),
      state: source.kind === "idle" ? "ended" : "running",
      endedTurns: previous?.endedTurns ?? new Set(),
      unnoticedEnds: previous?.unnoticedEnds ?? 0,
      said: "",
    };
    agents.set(thread, agent);
    return agent;
  }

  function finish(
    agent: Subagent,
    error: string | undefined,
    report: "pending" | "heard" | "closed",
  ) {
    notices.delete(agent);
    unheard.delete(agent);
    agent.error = error;
    agent.state = report === "heard" ? "reported" : "ended";
    if (report === "pending" && agent.parent === main()) {
      void agent.chat?.finished?.(error);
      agent.finishedAt ??= mainStep;
      unheard.add(agent);
    } else agent.chat?.end({ error, told: report === "heard" || agent.parent !== main() });
  }

  function activity(parent: string, id: string, item: Json, writer: AgentWriter | undefined) {
    const thread = nonEmpty(item.agentThreadId);
    if (!thread) return;
    let agent = agents.get(thread);
    if (item.kind === "completed") {
      if (agent?.parent !== parent) return;
      // WARNING: A completion notice has no turn ID and may belong to an earlier turn.
      if (agent.unnoticedEnds) agent.unnoticedEnds--;
      else if (agent.state === "running" && !notices.has(agent)) {
        agent.finishedAt = mainStep;
        notices.add(agent);
        if (parent === main()) void agent.chat?.finished?.(agent.error);
      }
      return;
    }
    const action = ACTIVITIES.get(item.kind);
    if (!action) return;
    const [name, text] = action;
    const title = readTitle(nonEmpty(item.agentPath));
    if (item.kind === "started") {
      agent = start(thread, parent, title, {
        kind: "spawn",
        call: id,
        model: nonEmpty(item.model),
      });
      if (!agent) return;
    } else if (item.kind === "interacted" && !agent) {
      // WARNING: A resumed session can address a child it hasn't seen working yet.
      agent = start(thread, parent, title, { kind: "idle" });
    }
    writer?.tool({ id, name, input: { title } });
    writer?.toolResult(id, { text, child: agent?.chat?.opened });
  }

  function spawn(parent: string, id: string, item: Json, writer: AgentWriter | undefined) {
    if (item.status !== "completed") return;
    const task = nonEmpty(item.prompt) ?? "Subagent";
    const children = strings(item.receiverThreadIds);
    let first: Subagent | undefined;
    for (const child of children) {
      const agent = start(child, parent, task, { kind: "spawn", call: id });
      first ??= agent;
    }
    if (!first && children.length) return;
    writer?.tool({ id, name: "delegate", input: { task, background: true } });
    writer?.toolResult(id, { text: "Working in the background.", child: first?.chat?.opened });
  }

  function waited(thread: string, item: Json, view: ThreadView | undefined) {
    const targets = strings(item.receiverThreadIds);
    const selected = (agent: Subagent) =>
      agent.parent === thread && (!targets.length || targets.includes(agent.thread));
    const reports: Subagent[] = [];
    for (const [child, raw] of Object.entries(record(item.agentsStates) ?? {})) {
      const agent = agents.get(child);
      if (agent?.state !== "running" || !selected(agent)) continue;
      const state = record(raw);
      const outcome = OUTCOME_BY_ENDED_AGENT_STATUS.get(str(state?.status) ?? "");
      if (!outcome) continue;
      const message = nonEmpty(state?.message);
      if (!agent.said && message) {
        agent.said = message;
        agent.view?.writer.text(message);
      }
      const error = outcome === "ok" ? undefined : (message ?? "It ended before it finished.");
      finish(agent, error, view ? "heard" : "closed");
      reports.push(agent);
    }
    const id = nonEmpty(item.id);
    if (!view || !id) return;
    const previous =
      thread === main() ? unheard : agents.values().filter((agent) => agent.state === "ended");
    for (const batch of [notices, previous]) {
      for (const child of batch) {
        if (!selected(child)) continue;
        finish(child, child.error, "heard");
        reports.push(child);
      }
    }
    const title = reports.map((agent) => agent.title).join(", ");
    view.writer.tool({ id, name: "await", input: title ? { title } : {} });
    view.writer.toolResult(id, {
      text: reports.length
        ? reports.map(({ error, said }) => error ?? said).join("\n\n")
        : "No subagent has finished yet.",
      child: reports[0]?.chat?.opened,
    });
  }

  function deliver(writer: AgentWriter) {
    function write({ title, error, chat, said }: Subagent) {
      const id = `await_${randomUUID()}`;
      writer.tool({ id, name: "await", input: { title } });
      writer.toolResult(id, {
        text: error ?? said,
        outcome: error === undefined ? "ok" : "error",
        child: chat?.opened,
      });
    }

    for (const child of notices) {
      if (child.finishedAt === mainStep) continue;
      finish(child, child.error, "heard");
      write(child);
    }
    for (const child of unheard) {
      if (child.finishedAt === mainStep) continue;
      write(child);
      finish(child, child.error, "heard");
    }
  }

  function endTurn() {
    for (const child of notices) finish(child, child.error, "closed");
    for (const child of unheard) finish(child, child.error, "closed");
    for (const report of commandReports.splice(0)) void report();
  }

  function leaveCommands(thread: string, view: ThreadView | undefined) {
    for (const [id, command] of commands) {
      if (command.thread !== thread || command.kind === "background") continue;
      const { title, process, output } = command;
      commands.set(id, { thread, title, process, kind: "background", step: "idle" });
      view?.writer.toolResult(id, { text: `Running in the background.\n${output}` });
      events?.background(id, { kind: "command", state: "working", title });
    }
  }

  function endCommand(
    id: string,
    command: Command,
    { text, outcome }: AgentToolResult,
    exitCode: number | undefined,
    writer: AgentWriter | undefined,
  ) {
    const { title, thread, kind, step } = command;
    if (thread === main() && step === "waiting") mainStep++;
    if (kind === "background") {
      events?.background(
        id,
        exitCode === -1
          ? undefined
          : { kind: "command", state: outcome === "ok" ? "done" : "error", title },
      );
    }
    if (exitCode === -1 || command.process === undefined || thread !== main()) return;
    if (kind === "background" && step === "waiting" && writer) {
      const line = `job_${randomUUID()}`;
      writer.tool({ id: line, name: "job", input: { id: title } });
      writer.toolResult(line, { text, outcome });
    }
    async function report() {
      // WARNING: A later command may reuse this process ID before a poll collects the old one.
      if (commands.values().some(({ process }) => process === command.process)) return;
      const collected = await terminate(command).then(
        (answer) => record(answer)?.terminated === false,
        () => true,
      );
      if (!collected) events?.commandEnded(title, text, outcome);
    }
    if (writer) commandReports.push(report);
    else void report();
  }

  async function endAwaitedCommands(thread: string | undefined) {
    const waiting = commands
      .values()
      .filter(
        (command) =>
          command.thread === thread && command.kind === "foreground" && command.step !== "idle",
      );
    await Promise.allSettled(waiting.map(terminate));
  }

  async function terminate(command: Command) {
    if (!command.process) return;
    return request("thread/backgroundTerminals/terminate", {
      threadId: command.thread,
      processId: command.process,
    });
  }

  return {
    get working() {
      return (
        agents.values().some((agent) => agent.state === "running" && !notices.has(agent)) ||
        commands.values().some((command) => command.kind === "background")
      );
    },
    hear,
    endTurn,
    endAwaitedCommands,
    async stop(id: string) {
      const command = commands.get(id);
      if (command) await terminate(command);
      if (agents.get(id)?.state === "running") {
        await endAwaitedCommands(id);
        // WARNING: Without a turn ID Codex interrupts even a turn it hasn't announced yet.
        await request("turn/interrupt", { threadId: id, turnId: "" });
      }
    },
    endAll(error: string) {
      commandReports.length = 0;
      endTurn();
      for (const agent of agents.values()) {
        if (agent.state !== "running") continue;
        agent.state = "ended";
        agent.chat?.end({ error, told: false });
      }
      for (const [id, command] of commands) {
        if (command.kind === "background") events?.background(id, undefined);
      }
      commands.clear();
    },
  };
}

function readTitle(path: string | undefined) {
  const name = path?.split("/").at(-1)?.replaceAll("_", " ") ?? "";
  return name ? name[0].toUpperCase() + name.slice(1) : "Subagent";
}

function reportUsage(writer: AgentWriter, last: Json | undefined) {
  const input = num(last?.inputTokens) ?? 0;
  const cached = num(last?.cachedInputTokens) ?? 0;
  const cacheWrite = num(last?.cacheWriteInputTokens);
  writer.usage({
    input: Math.max(0, input - cached - (cacheWrite ?? 0)),
    output: num(last?.outputTokens),
    cache_read: cached,
    cache_write: cacheWrite,
  });
}

function showPatch(view: ThreadView, cwd: string) {
  const { patch, diffRoots, turnDiff, written } = view;
  if (!patch) return;
  view.patch = undefined;
  const edits = readFileChangeEdits(patch.item, cwd, diffRoots, turnDiff, written);
  for (const { path, new_text } of edits) {
    if (new_text === undefined) written.delete(path);
    else written.set(path, new_text);
  }
  showResult(view.writer, patch.id, patch.item, { ...buildToolResult(patch.item), edits });
}

function showResult(writer: AgentWriter, id: string, item: Json, result?: AgentToolResult) {
  const tool = extractToolCall(item);
  if (!tool) return;
  writer.tool({ id, ...tool });
  writer.toolResult(id, { edits: [], ...(result ?? buildToolResult(item)) });
}
