import { randomUUID } from "node:crypto";
import type { ChatsWrite } from "@nyte-ai/sdk/server";
import type { AgentWriter } from "../agents/writer.ts";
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

/** Where one turn of a thread shows. */
export interface ThreadView {
  readonly writer: AgentWriter;
  readonly streamedItemIds: Set<string>;
  /** Whether a report can land in it. One can't in a summary, nor in a turn that was stopped. */
  takesReports: boolean;
  readonly diffRoots: readonly string[];
  /** The last patch, while the turn's diff after it hasn't come. */
  patch: Json | undefined;
  readonly written: Map<string, string>;
  turnDiff: string;
}

export const threadView = (writer: AgentWriter, cwd: string, takesReports = true): ThreadView => ({
  writer,
  streamedItemIds: new Set(),
  takesReports,
  diffRoots: findDiffRoots(cwd),
  patch: undefined,
  written: new Map(),
  turnDiff: "",
});

interface Subagent {
  readonly thread: string;
  readonly parent: string;
  readonly title: string;
  readonly endedTurns: Set<string>;
  unnoticedEnds: number;
  chat: SubagentChat | undefined;
  view: ThreadView | undefined;
  turnId: string | undefined;
  live: boolean;
  said: string;
  saidItemId: string | undefined;
  error: string | undefined;
  stepOver: boolean;
  waited: boolean;
}

interface Command {
  readonly thread: string;
  readonly process: string | undefined;
  readonly line: string;
  output: string;
  awaited: boolean;
  outlived: boolean;
  left: boolean;
}

const idleSubagent = (
  from: Pick<Subagent, "thread" | "parent" | "title">,
  endedTurns = new Set<string>(),
  unnoticedEnds = 0,
): Subagent => ({
  ...from,
  endedTurns,
  unnoticedEnds,
  chat: undefined,
  view: undefined,
  turnId: undefined,
  live: false,
  said: "",
  saidItemId: undefined,
  error: undefined,
  stepOver: false,
  waited: false,
});

export interface CodexThreads {
  readonly working: boolean;
  /** Takes what Codex says of any thread. `view` is where the main thread's own turn shows, when one is going. */
  hear(method: string, sent: Json, view: ThreadView | undefined): void;
  /** Ends the commands an interrupted turn of the thread was still waiting on. */
  endAwaitedCommands(thread: string | undefined): Promise<void>;
  stop(id: string): Promise<void>;
  endTurn(): void;
  endAll(error: string): void;
}

const ACTIVITIES = new Map<unknown, readonly [name: string, text: string]>([
  ["started", ["delegate", "Working in the background."]],
  ["interacted", ["send", "Sent."]],
  ["interrupted", ["stop", "Stopped."]],
]);

/** Follows the subagents Codex runs as threads of their own, and the commands its threads leave running. */
export function trackThreads(options: {
  readonly cwd: string;
  readonly main: () => string | undefined;
  readonly events: SessionEvents | undefined;
  readonly request: (method: string, params: Json) => Promise<unknown>;
}): CodexThreads {
  const { cwd, main, events, request } = options;
  const subagents = new Map<string, Subagent>();
  const commands = new Map<string, Command>();
  let unheard: Subagent[] = [];
  const completionNotices = new Set<Subagent>();
  const commandReports: (() => Promise<void>)[] = [];
  const early = new Map<string, (readonly [method: string, sent: Json])[]>();

  const startSubagent = (
    from: Pick<Subagent, "thread" | "parent" | "title">,
    start: { readonly call: string; readonly task: string; readonly model?: string },
  ): Subagent | undefined => {
    const { thread, parent, title } = from;
    if (thread === main()) return undefined;
    const existing = subagents.get(thread);

    if (start.call !== "" && (existing?.live || existing?.chat !== undefined)) return undefined;
    const chat = events?.subagent(thread, {
      ...start,
      parent: parent === main() ? undefined : parent,
      title,
      background: true,
    });
    const subagent: Subagent = {
      ...idleSubagent({ thread, parent, title }, existing?.endedTurns, existing?.unnoticedEnds),
      chat,
      view: chat && threadView(chat.writer, cwd),
      live: true,
    };

    subagents.set(thread, subagent);

    return subagent;
  };

  const end = ({ chat, error }: Subagent, told: boolean): void => chat?.end({ error, told });

  const writeReport = (view: ThreadView, { title, chat, said, error }: Subagent): void => {
    const id = `await_${randomUUID()}`;

    view.writer.tool({ id, name: "await", input: { title } });
    view.writer.toolResult(id, {
      text: error ?? said,
      outcome: error === undefined ? "ok" : "error",
      child: chat?.opened,
    });
  };

  const endSubagent = (
    subagent: Subagent,
    error: string | undefined,
    view: ThreadView | undefined,
  ): void => {
    if (!subagent.live) return;
    completionNotices.delete(subagent);
    subagent.live = false;
    subagent.error = error;

    if (subagent.parent !== main()) end(subagent, true);
    else if (view === undefined) end(subagent, false);
    else {
      void subagent.chat?.finished?.(error);
      unheard.push(subagent);
    }
  };

  const hearCompleted = (subagent: Subagent, error: string | undefined): void => {
    if (!subagent.live) return;
    completionNotices.delete(subagent);
    subagent.live = false;
    subagent.error = error;
    subagent.waited = true;
    end(subagent, true);
  };

  const stepEnded = (): void => {
    for (const child of completionNotices) child.stepOver = true;
    for (const child of unheard) child.stepOver = true;
  };

  const endTurn = (): void => {
    for (const child of completionNotices) endSubagent(child, child.error, undefined);
    for (const ended of unheard.splice(0)) end(ended, false);
    for (const report of commandReports.splice(0)) void report();
  };

  const hearActivity = (thread: string, item: Json, view: ThreadView | undefined): void => {
    const id = nonEmpty(item["id"]);
    const child = nonEmpty(item["agentThreadId"]);

    if (id === undefined || child === undefined) return;
    if (item["kind"] === "completed") {
      const agent = subagents.get(child);

      if (agent?.parent !== thread) return;
      if (agent.unnoticedEnds > 0) {
        agent.unnoticedEnds -= 1;

        return;
      }
      if (agent.live && !completionNotices.has(agent)) {
        // WARNING: a completion notice has no turn ID and may belong to an earlier turn.
        completionNotices.add(agent);
        if (agent.parent === main()) void agent.chat?.finished?.(agent.error);
      }

      return;
    }
    const [name, text] = ACTIVITIES.get(item["kind"]) ?? [];

    if (name === undefined || text === undefined) return;
    const title = readTitle(nonEmpty(item["agentPath"]));

    // WARNING: a resumed thread knows subagents this session never started, and only their next turn says they work.
    if (item["kind"] === "interacted" && child !== main() && !subagents.has(child)) {
      subagents.set(child, idleSubagent({ thread: child, parent: thread, title }));
    }
    const subagent =
      item["kind"] === "started"
        ? startSubagent(
            { thread: child, parent: thread, title },
            { call: id, task: title, model: nonEmpty(item["model"]) },
          )
        : subagents.get(child);

    if (item["kind"] === "started" && subagent === undefined) return;
    view?.writer.tool({ id, name, input: { title } });
    view?.writer.toolResult(id, { text, child: subagent?.chat?.opened });
  };

  const hearSpawned = (thread: string, item: Json, view: ThreadView | undefined): void => {
    const id = nonEmpty(item["id"]);
    const task = nonEmpty(item["prompt"]) ?? "Subagent";

    if (id === undefined || item["status"] !== "completed") return;
    const children = strings(item["receiverThreadIds"]);
    let first: Subagent | undefined;

    for (const child of children) {
      const started = startSubagent(
        { thread: child, parent: thread, title: task },
        { call: id, task },
      );

      first ??= started;
    }
    if (first === undefined && children.length > 0) return;

    view?.writer.tool({ id, name: "delegate", input: { task, background: true } });
    view?.writer.toolResult(id, { text: "Working in the background.", child: first?.chat?.opened });
  };

  const hearWaited = (thread: string, item: Json, view: ThreadView | undefined): void => {
    const id = nonEmpty(item["id"]);
    const targets = strings(item["receiverThreadIds"]);
    const selected = (agent: Subagent): boolean =>
      agent.parent === thread && (targets.length === 0 || targets.includes(agent.thread));

    const reported: Subagent[] = [];

    for (const [child, state] of Object.entries(record(item["agentsStates"]) ?? {})) {
      const subagent = subagents.get(child);
      const status = record(state);
      const outcome = OUTCOME_BY_ENDED_AGENT_STATUS.get(str(status?.["status"]) ?? "");

      if (!subagent?.live || !selected(subagent) || outcome === undefined) continue;
      const message = nonEmpty(status?.["message"]);

      if (subagent.said === "" && message !== undefined) {
        subagent.said = message;
        subagent.view?.writer.text(message);
      }
      const error = outcome === "ok" ? undefined : (message ?? "It ended before it finished.");

      if (view === undefined) {
        endSubagent(subagent, error, undefined);
      } else {
        hearCompleted(subagent, error);
        reported.push(subagent);
      }
    }
    if (id === undefined || view === undefined) return;
    for (const child of completionNotices) {
      if (!selected(child)) continue;
      hearCompleted(child, child.error);
      reported.push(child);
    }
    const previous =
      thread === main()
        ? unheard.filter(selected)
        : [...subagents.values()].filter(
            (agent) => selected(agent) && !agent.live && !agent.waited,
          );

    if (thread === main()) unheard = unheard.filter((agent) => !selected(agent));
    for (const subagent of previous) {
      subagent.waited = true;
      end(subagent, true);
      reported.push(subagent);
    }
    const title = reported.map((subagent) => subagent.title).join(", ");

    view.writer.tool({ id, name: "await", input: title === "" ? {} : { title } });
    view.writer.toolResult(id, {
      text:
        reported.length === 0
          ? "No subagent has finished yet."
          : reported.map(({ error, said }) => error ?? said).join("\n\n"),
      child: reported[0]?.chat?.opened,
    });
  };

  const hearItem = (
    method: string,
    thread: string,
    item: Json,
    view: ThreadView | undefined,
  ): boolean => {
    const id = nonEmpty(item["id"]);
    const completed = method === "item/completed";

    switch (item["type"]) {
      case "subAgentActivity":
        if (completed) hearActivity(thread, item, view);

        return true;
      case "collabAgentToolCall":
        if (item["tool"] === "spawnAgent") {
          if (completed) hearSpawned(thread, item, view);

          return true;
        }
        if (item["tool"] === "wait" && completed) {
          hearWaited(thread, item, view?.takesReports === false ? undefined : view);

          return true;
        }

        return false;
      case "commandExecution": {
        if (id === undefined) return false;
        if (!completed) {
          commands.set(id, {
            thread,
            process: nonEmpty(item["processId"]),
            line: str(item["command"]) ?? "",
            output: "",
            awaited: true,
            outlived: false,
            left: false,
          });

          return false;
        }
        const command = commands.get(id);

        commands.delete(id);
        if (command === undefined) return false;
        if (command.thread === main() && command.awaited && command.outlived) {
          stepEnded();
        }
        endCommand(id, command, item, view);

        return command.left;
      }
      default:
        return false;
    }
  };

  const endCommand = (
    id: string,
    command: Command,
    item: Json,
    view: ThreadView | undefined,
  ): void => {
    const { text, outcome } = buildToolResult(item);
    const stopped = num(item["exitCode"]) === -1;
    const title = shortLine(command.line);

    if (command.left) {
      events?.background(
        id,
        stopped
          ? undefined
          : { kind: "command", state: outcome === "ok" ? "done" : "error", title },
      );
    }
    if (stopped || command.process === undefined || command.thread !== main()) return;
    if (command.left && command.awaited && view !== undefined) {
      const line = `job_${randomUUID()}`;

      view.writer.tool({ id: line, name: "job", input: { id: title } });
      view.writer.toolResult(line, { text, outcome });
    }
    const report = async (): Promise<void> => {
      // WARNING: Codex keeps an ended command until a poll collects it, so one it can't find is one the agent has heard of.
      const collected =
        commands.values().some(({ process }) => process === command.process) ||
        (await terminate(command).then(
          (answer) => record(answer)?.["terminated"] === false,
          () => true,
        ));

      if (!collected) events?.commandEnded(title, text, outcome);
    };

    if (view === undefined) void report();
    else commandReports.push(report);
  };

  const leaveCommands = (thread: string, view: ThreadView | undefined): void => {
    for (const [id, command] of commands) {
      if (command.thread !== thread || command.left) continue;
      command.left = true;
      command.outlived = true;
      command.awaited = false;
      view?.writer.toolResult(id, { text: `Running in the background.\n${command.output}` });
      events?.background(id, {
        kind: "command",
        state: "working",
        title: shortLine(command.line),
      });
    }
  };

  const hear = (method: string, sent: Json, shown: ThreadView | undefined): void => {
    const thread = str(sent["threadId"]);
    if (thread === undefined) return;
    let subagent = subagents.get(thread);
    // WARNING: Codex can tell of a subagent's own turn before it tells who started it.
    if (thread !== main() && subagent === undefined) {
      if (!/delta$/iu.test(method)) {
        early.set(thread, [...(early.get(thread) ?? []), [method, sent]]);
      }

      return;
    }
    const mainView = shown?.takesReports === false ? undefined : shown;
    if (method === "turn/started" && subagent !== undefined) {
      const turnId = nonEmpty(record(sent["turn"])?.["id"]);

      if (turnId !== undefined && (subagent.turnId === turnId || subagent.endedTurns.has(turnId))) {
        return;
      }
      if (completionNotices.has(subagent)) endSubagent(subagent, subagent.error, undefined);
      if (!subagent.live) {
        const pending = unheard.indexOf(subagent);

        if (pending >= 0) {
          unheard.splice(pending, 1);
          end(subagent, false);
        }
        subagent = startSubagent(subagent, { call: "", task: subagent.title });
      }
      if (subagent !== undefined) subagent.turnId = turnId;
    }
    if (method === "turn/completed" && subagent !== undefined) {
      const turnId = nonEmpty(record(sent["turn"])?.["id"]);

      if (
        turnId !== undefined &&
        (subagent.endedTurns.has(turnId) ||
          (subagent.turnId !== undefined && turnId !== subagent.turnId))
      ) {
        return;
      }
    }
    const view = subagent === undefined ? shown : subagent.view;
    const command = commands.get(str(sent["itemId"]) ?? "");
    const item = record(sent["item"]);

    if (method === "item/commandExecution/outputDelta" && command !== undefined) {
      command.output += str(sent["delta"]) ?? "";
    } else if (method === "item/commandExecution/terminalInteraction" && command !== undefined) {
      command.awaited = true;
    } else if (method === "thread/tokenUsage/updated") {
      for (const running of commands.values()) {
        if (running.thread === thread) running.outlived = true;
      }
      if (subagent === undefined) stepEnded();
    } else if (method === "item/started" && subagent === undefined && mainView !== undefined) {
      for (const child of completionNotices) {
        if (!child.stepOver) continue;
        hearCompleted(child, child.error);
        writeReport(mainView, child);
      }
      const heard = unheard.filter((ended) => ended.stepOver);

      unheard = unheard.filter((ended) => !ended.stepOver);
      for (const ended of heard) {
        writeReport(mainView, ended);
        end(ended, true);
      }
    }

    if (view !== undefined && method === "turn/diff/updated") {
      view.turnDiff = str(sent["diff"]) ?? "";
      showPatch(view, cwd);
    } else if (view !== undefined && method === "turn/completed") {
      showPatch(view, cwd);
    }
    if (method === "item/started" && item !== undefined && extractToolCall(item) !== undefined) {
      for (const running of commands.values()) {
        if (running.thread === thread && running.outlived) running.awaited = false;
      }
    }

    if (method === "item/started" && item?.["phase"] === "final_answer") {
      leaveCommands(thread, view);
    }

    const taken =
      (method === "item/started" || method === "item/completed") &&
      item !== undefined &&
      hearItem(method, thread, item, view);

    for (const [child, missed] of early) {
      if (!subagents.has(child)) continue;
      early.delete(child);
      for (const [before, told] of missed) hear(before, told, shown);
    }

    if (!taken && view !== undefined) showThread(view, method, sent, cwd);
    if (subagent !== undefined && method === "item/agentMessage/delta") {
      const delta = str(sent["delta"]) ?? "";
      const itemId = nonEmpty(sent["itemId"]);

      if (delta !== "") {
        subagent.said =
          itemId !== undefined && subagent.saidItemId !== itemId ? delta : subagent.said + delta;
        subagent.saidItemId = itemId ?? subagent.saidItemId;
      }
    }
    if (
      subagent !== undefined &&
      method === "item/completed" &&
      item?.["type"] === "agentMessage"
    ) {
      subagent.said = nonEmpty(item["text"]) ?? subagent.said;
      subagent.saidItemId = nonEmpty(item["id"]) ?? subagent.saidItemId;
    }
    if (method === "error" && subagent !== undefined && sent["willRetry"] !== true) {
      subagent.error = nonEmpty(record(sent["error"])?.["message"]);
    }
    if (method !== "turn/completed") return;
    leaveCommands(thread, view);
    if (subagent === undefined) {
      void view?.writer.flush();
      endTurn();

      return;
    }
    const turn = record(sent["turn"]);
    const completedTurnId = nonEmpty(turn?.["id"]);

    if (completedTurnId !== undefined) subagent.endedTurns.add(completedTurnId);
    if (subagent.live && !completionNotices.has(subagent)) subagent.unnoticedEnds += 1;

    endSubagent(
      subagent,
      turn?.["status"] === "completed"
        ? undefined
        : (nonEmpty(record(turn?.["error"])?.["message"]) ??
            subagent.error ??
            "It was interrupted."),
      mainView,
    );
  };

  return {
    get working() {
      return (
        subagents.values().some((subagent) => subagent.live && !completionNotices.has(subagent)) ||
        commands.values().some((command) => command.left)
      );
    },

    hear,
    endTurn,
    endAwaitedCommands,

    async stop(id) {
      const subagent = subagents.get(id);
      const command = commands.get(id);

      if (command !== undefined) await terminate(command);
      // WARNING: without an ID Codex interrupts whatever turn is going, even one it hasn't told of yet.
      if (subagent?.live === true) {
        await endAwaitedCommands(id);
        await request("turn/interrupt", { threadId: id, turnId: "" });
      }
    },

    endAll(error) {
      commandReports.length = 0;
      endTurn();
      for (const subagent of subagents.values()) {
        if (!subagent.live) continue;
        subagent.live = false;
        subagent.chat?.end({ error, told: false });
      }
      for (const [id, command] of commands) if (command.left) events?.background(id, undefined);
      commands.clear();
    },
  };

  async function endAwaitedCommands(thread: string | undefined): Promise<void> {
    const awaited = [...commands.values()].filter(
      (command) => command.thread === thread && command.awaited && !command.left,
    );

    await Promise.allSettled(awaited.map((command) => terminate(command)));
  }

  async function terminate(command: Command): Promise<unknown> {
    if (command.process === undefined) return undefined;

    return request("thread/backgroundTerminals/terminate", {
      threadId: command.thread,
      processId: command.process,
    });
  }
}

function readTitle(agentPath: string | undefined): string {
  const name = agentPath?.split("/").at(-1)?.replaceAll("_", " ") ?? "";

  return name === "" ? "Subagent" : `${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`;
}

function shortLine(command: string): string {
  return /^\S*\/(?:ba|z)?sh -lc '(.*)'$/su.exec(command)?.[1] ?? command;
}

function showThread(view: ThreadView, method: string, sent: Json, cwd: string): void {
  const { writer, streamedItemIds } = view;
  const itemId = str(sent["itemId"]) ?? "";
  const delta = str(sent["delta"]) ?? "";

  switch (method) {
    case "item/agentMessage/delta":
      if (itemId !== "" && delta !== "") streamedItemIds.add(itemId);
      writer.text(delta);
      break;
    case "item/reasoning/summaryPartAdded":
      if (itemId !== "" && streamedItemIds.has(`${itemId}:summary`)) writer.thinking("\n\n");
      break;
    case "item/reasoning/summaryTextDelta":
      if (itemId !== "" && delta !== "") {
        streamedItemIds.add(itemId);
        streamedItemIds.add(`${itemId}:summary`);
      }
      writer.thinking(delta);
      break;
    case "item/reasoning/textDelta":
      if (itemId === "" || !streamedItemIds.has(`${itemId}:summary`)) {
        if (itemId !== "" && delta !== "") streamedItemIds.add(itemId);
        writer.thinking(delta);
      }
      break;
    case "item/commandExecution/outputDelta":
    case "item/fileChange/outputDelta":
      writer.toolOutput(itemId, delta);
      break;
    case "item/started": {
      const item = record(sent["item"]);
      const id = nonEmpty(item?.["id"]);
      const tool = item === undefined ? undefined : extractToolCall(item);

      if (id !== undefined && tool !== undefined) writer.tool({ id, ...tool });
      break;
    }
    case "item/completed":
      showCompleted(view, record(sent["item"]), cwd);
      break;
    case "turn/plan/updated": {
      const id = `plan_${randomUUID()}`;

      writer.tool({
        id,
        name: "update_plan",
        input: { plan: sent["plan"], explanation: sent["explanation"] },
      });
      writer.toolResult(id, { text: "Plan updated", outcome: "ok" });
      break;
    }
    case "thread/tokenUsage/updated": {
      const last = record(record(sent["tokenUsage"])?.["last"]);
      const input = num(last?.["inputTokens"]) ?? 0;
      const cached = num(last?.["cachedInputTokens"]) ?? 0;
      const cacheWrite = num(last?.["cacheWriteInputTokens"]);

      writer.usage({
        input: Math.max(0, input - cached - (cacheWrite ?? 0)),
        output: num(last?.["outputTokens"]),
        cache_read: cached,
        cache_write: cacheWrite,
      });
      break;
    }
  }
}

function showCompleted(view: ThreadView, item: Json | undefined, cwd: string): void {
  const id = nonEmpty(item?.["id"]);

  if (item === undefined || id === undefined) return;
  const { writer } = view;

  if (item["type"] === "agentMessage") {
    if (!view.streamedItemIds.has(id)) writer.text(str(item["text"]) ?? "");
  } else if (item["type"] === "reasoning") {
    if (!view.streamedItemIds.has(id)) writer.thinking(strings(item["summary"]).join("\n\n"));
  } else if (item["type"] === "fileChange" && item["status"] === "completed") {
    showPatch(view, cwd);
    view.patch = item;
  } else {
    showResult(view, item, []);
  }
}

function showPatch(view: ThreadView, cwd: string): void {
  const { patch, diffRoots, turnDiff, written } = view;

  if (patch === undefined) return;
  view.patch = undefined;
  const edits = readFileChangeEdits(patch, cwd, diffRoots, turnDiff, written);

  for (const { path, new_text } of edits) {
    if (new_text === undefined) written.delete(path);
    else written.set(path, new_text);
  }
  showResult(view, patch, edits);
}

function showResult({ writer }: ThreadView, item: Json, edits: ChatsWrite[]): void {
  const id = nonEmpty(item["id"]);
  const tool = extractToolCall(item);

  if (id === undefined || tool === undefined) return;
  writer.tool({ id, ...tool });
  writer.toolResult(id, { ...buildToolResult(item), edits });
}
