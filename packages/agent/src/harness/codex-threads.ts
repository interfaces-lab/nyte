import { randomUUID } from "node:crypto";
import type { AgentWriter } from "../agents/writer.ts";
import { nonEmpty, num, record, str, strings } from "../read.ts";
import type { Json } from "../read.ts";
import {
  buildToolResult,
  extractToolCall,
  OUTCOME_BY_ENDED_AGENT_STATUS,
  readFileChangeEdits,
  snapshotFiles,
} from "./codex-items.ts";
import type { SessionEvents, SubagentChat } from "./harness.ts";

/** Where one turn of a thread shows. */
export interface ThreadView {
  readonly writer: AgentWriter;
  readonly streamedItemIds: Set<string>;
  readonly fileSnapshots: Map<string, Map<string, string>>;
}

export const threadView = (writer: AgentWriter): ThreadView => ({
  writer,
  streamedItemIds: new Set(),
  fileSnapshots: new Map(),
});

interface Subagent {
  readonly thread: string;
  readonly parent: string;
  readonly title: string;
  chat: SubagentChat | undefined;
  view: ThreadView | undefined;
  turn: string | undefined;
  live: boolean;
  said: string;
  error: string | undefined;
}

interface Command {
  readonly thread: string;
  readonly process: string | undefined;
  readonly line: string;
  output: string;
  stepsSince: number;
  asked: boolean;
  left: boolean;
}

interface Ended {
  readonly subagent: Subagent;
  readonly error: string | undefined;
  stepOver: boolean;
}

export interface CodexThreads {
  readonly working: boolean;
  /** Takes what Codex says of any thread. `view` is where the main thread's own turn shows, when one is going. */
  hear(method: string, sent: Json, view: ThreadView | undefined): void;
  /** Ends the commands an interrupted turn of the main thread was still waiting on. */
  endAwaitedCommands(): Promise<void>;
  stop(id: string): Promise<void>;
  endAll(error: string): void;
}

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
  let unheard: Ended[] = [];

  const startSubagent = (
    from: Pick<Subagent, "thread" | "parent" | "title">,
    start: { readonly call: string; readonly task: string; readonly model?: string },
  ): Subagent => {
    const { thread, parent, title } = from;
    const chat = events?.subagent(thread, {
      ...start,
      parent: parent === main() ? undefined : parent,
      title,
      background: true,
    });
    const subagent: Subagent = {
      ...from,
      chat,
      view: chat && threadView(chat.writer),
      turn: undefined,
      live: true,
      said: "",
      error: undefined,
    };

    subagents.set(thread, subagent);

    return subagent;
  };

  const end = (ended: Ended, told: boolean): void =>
    ended.subagent.chat?.end({ error: ended.error, told });

  const goOn = (subagent: Subagent): void => {
    const heard = unheard.filter((ended) => ended.subagent === subagent);

    unheard = unheard.filter((ended) => ended.subagent !== subagent);
    for (const ended of heard) end(ended, true);
    const again = startSubagent(subagent, { call: "", task: subagent.title });

    again.turn = subagent.turn;
  };

  const writeReport = (view: ThreadView, { subagent, error }: Ended): void => {
    const id = `await_${randomUUID()}`;

    view.writer.tool({ id, name: "await", input: { title: subagent.title } });
    view.writer.toolResult(id, {
      text: error ?? subagent.said,
      outcome: error === undefined ? "ok" : "error",
      child: subagent.chat?.opened,
    });
  };

  const endSubagent = (
    subagent: Subagent,
    error: string | undefined,
    view: ThreadView | undefined,
  ): void => {
    if (!subagent.live) return;
    subagent.live = false;
    const ended = { subagent, error, stepOver: false };

    if (subagent.parent !== main()) end(ended, true);
    else if (view === undefined) end(ended, false);
    else unheard.push(ended);
  };

  const hearActivity = (thread: string, item: Json, view: ThreadView | undefined): void => {
    const id = nonEmpty(item["id"]);
    const child = nonEmpty(item["agentThreadId"]);

    if (id === undefined || child === undefined) return;
    const known = subagents.get(child);
    const title = known?.title ?? readTitle(nonEmpty(item["agentPath"]));

    if (item["kind"] === "started" && known === undefined) {
      const started = startSubagent(
        { thread: child, parent: thread, title },
        { call: id, task: title, model: nonEmpty(item["model"]) },
      );

      view?.writer.tool({ id, name: "delegate", input: { title, background: true } });
      view?.writer.toolResult(id, {
        text: "Working in the background.",
        child: started.chat?.opened,
      });
    } else if (item["kind"] === "interacted") {
      view?.writer.tool({ id, name: "send", input: { title } });
      view?.writer.toolResult(id, { text: "Sent.", child: known?.chat?.opened });
    } else if (item["kind"] === "interrupted") {
      view?.writer.tool({ id, name: "stop", input: { title } });
      view?.writer.toolResult(id, { text: "Stopped.", child: known?.chat?.opened });
    }
  };

  const hearSpawned = (thread: string, item: Json, view: ThreadView | undefined): void => {
    const id = nonEmpty(item["id"]);
    const task = nonEmpty(item["prompt"]) ?? "Subagent";

    if (id === undefined || item["status"] !== "completed") return;
    const chats = strings(item["receiverThreadIds"]).map(
      (child) =>
        startSubagent({ thread: child, parent: thread, title: task }, { call: id, task }).chat,
    );

    view?.writer.tool({ id, name: "delegate", input: { task, background: true } });
    view?.writer.toolResult(id, { text: "Working in the background.", child: chats[0]?.opened });
  };

  const hearWaited = (item: Json, view: ThreadView | undefined): void => {
    const id = nonEmpty(item["id"]);

    for (const [thread, state] of Object.entries(record(item["agentsStates"]) ?? {})) {
      const subagent = subagents.get(thread);
      const status = record(state);
      const outcome = OUTCOME_BY_ENDED_AGENT_STATUS.get(str(status?.["status"]) ?? "");

      if (subagent?.live !== true || outcome === undefined) continue;
      const message = nonEmpty(status?.["message"]);

      if (subagent.said === "" && message !== undefined) {
        subagent.said = message;
        subagent.view?.writer.text(message);
      }
      endSubagent(
        subagent,
        outcome === "ok" ? undefined : (message ?? "It ended before it finished."),
        view,
      );
    }
    if (id === undefined || view === undefined) return;
    const reported = unheard;

    unheard = [];
    for (const ended of reported) end(ended, true);
    view.writer.tool({ id, name: "await", input: titles(reported) });
    view.writer.toolResult(id, {
      text:
        reported.length === 0
          ? "No subagent has finished yet."
          : reported.map(({ subagent, error }) => error ?? subagent.said).join("\n\n"),
      child: reported[0]?.subagent.chat?.opened,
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
          hearWaited(item, view);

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
            stepsSince: 0,
            asked: false,
            left: false,
          });

          return false;
        }
        const command = commands.get(id);

        commands.delete(id);
        if (command?.left !== true) return false;
        endCommand(id, command, item, view);

        return true;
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

    events?.background(
      id,
      stopped ? undefined : { kind: "command", state: outcome === "ok" ? "done" : "error", title },
    );
    if (stopped || command.thread !== main()) return;
    if (command.asked && view !== undefined) {
      const line = `job_${randomUUID()}`;

      view.writer.tool({ id: line, name: "job", input: { id: title } });
      view.writer.toolResult(line, { text, outcome });
    } else {
      events?.commandEnded({ command: title, text, outcome });
    }
  };

  const leaveCommands = (thread: string, view: ThreadView | undefined): void => {
    for (const [id, command] of commands) {
      if (command.thread !== thread || command.left) continue;
      command.left = true;
      view?.writer.toolResult(id, { text: `Running in the background.\n${command.output}` });
      events?.background(id, {
        kind: "command",
        state: "working",
        title: shortLine(command.line),
      });
    }
  };

  return {
    get working() {
      return (
        subagents.values().some((subagent) => subagent.live) ||
        commands.values().some((command) => command.left)
      );
    },

    hear(method, sent, mainView) {
      const thread = str(sent["threadId"]);
      const subagent = subagents.get(thread ?? "");

      if (thread === undefined || (thread !== main() && subagent === undefined)) return;
      if (method === "turn/started" && subagent !== undefined) {
        subagent.turn = nonEmpty(record(sent["turn"])?.["id"]);
        if (!subagent.live) goOn(subagent);
      }
      const view = subagent === undefined ? mainView : subagents.get(thread)?.view;
      const command = commands.get(str(sent["itemId"]) ?? "");
      const item = record(sent["item"]);

      if (method === "item/commandExecution/outputDelta" && command !== undefined) {
        command.output += str(sent["delta"]) ?? "";
      } else if (method === "item/commandExecution/terminalInteraction" && command !== undefined) {
        command.asked = true;
      } else if (method === "thread/tokenUsage/updated") {
        for (const running of commands.values()) {
          if (running.thread !== thread) continue;
          running.stepsSince += 1;
          running.asked = false;
        }
        if (subagent === undefined) for (const ended of unheard) ended.stepOver = true;
      } else if (method === "item/started" && subagent === undefined && mainView !== undefined) {
        const heard = unheard.filter((ended) => ended.stepOver);

        unheard = unheard.filter((ended) => !ended.stepOver);
        for (const ended of heard) {
          writeReport(mainView, ended);
          end(ended, true);
        }
      }

      if (method === "item/started" && item?.["phase"] === "final_answer") {
        leaveCommands(thread, view);
      }

      const taken =
        (method === "item/started" || method === "item/completed") &&
        item !== undefined &&
        hearItem(method, thread, item, view);

      if (!taken && view !== undefined) showThread(view, method, sent, cwd);
      if (
        subagent !== undefined &&
        method === "item/completed" &&
        item?.["type"] === "agentMessage"
      ) {
        subagent.said = str(item["text"]) ?? subagent.said;
      }
      if (method === "error" && subagent !== undefined && sent["willRetry"] !== true) {
        subagent.error = nonEmpty(record(sent["error"])?.["message"]);
      }
      if (method !== "turn/completed") return;
      leaveCommands(thread, view);
      if (subagent === undefined) {
        const reports = unheard;

        unheard = [];
        for (const ended of reports) end(ended, false);

        return;
      }
      const turn = record(sent["turn"]);

      endSubagent(
        subagents.get(thread) ?? subagent,
        turn?.["status"] === "completed"
          ? undefined
          : (nonEmpty(record(turn?.["error"])?.["message"]) ??
              subagent.error ??
              "It was interrupted."),
        mainView,
      );
    },

    async endAwaitedCommands() {
      const awaited = [...commands.values()].filter(
        (command) => command.thread === main() && (command.stepsSince === 0 || command.asked),
      );

      await Promise.allSettled(awaited.map((command) => terminate(command)));
    },

    async stop(id) {
      const subagent = subagents.get(id);
      const command = commands.get(id);

      if (command !== undefined) await terminate(command);
      if (subagent?.live === true && subagent.turn !== undefined) {
        await request("turn/interrupt", { threadId: id, turnId: subagent.turn });
      }
    },

    endAll(error) {
      unheard = [];
      for (const subagent of subagents.values()) {
        subagent.live = false;
        subagent.chat?.end({ error, told: false });
      }
      for (const [id, command] of commands) if (command.left) events?.background(id, undefined);
      commands.clear();
    },
  };

  async function terminate(command: Command): Promise<void> {
    if (command.process === undefined) return;
    await request("thread/backgroundTerminals/terminate", {
      threadId: command.thread,
      processId: command.process,
    });
  }
}

function titles(reported: readonly Ended[]): Json {
  return reported.length === 0
    ? {}
    : { title: reported.map(({ subagent }) => subagent.title).join(", ") };
}

function readTitle(agentPath: string | undefined): string {
  const name = agentPath?.split("/").at(-1)?.replaceAll("_", " ") ?? "";

  return name === "" ? "Subagent" : `${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`;
}

function shortLine(command: string): string {
  return /^\S*\/(?:ba|z)?sh -lc '(.*)'$/su.exec(command)?.[1] ?? command;
}

function showThread(view: ThreadView, method: string, sent: Json, cwd: string): void {
  const { writer, streamedItemIds, fileSnapshots } = view;
  const itemId = str(sent["itemId"]) ?? "";
  const delta = str(sent["delta"]) ?? "";

  switch (method) {
    case "item/agentMessage/delta":
      if (itemId !== "") streamedItemIds.add(itemId);
      writer.text(delta);
      break;
    case "item/reasoning/summaryPartAdded":
      if (itemId !== "" && streamedItemIds.has(`${itemId}:summary`)) writer.thinking("\n\n");
      break;
    case "item/reasoning/summaryTextDelta":
      if (itemId !== "") {
        streamedItemIds.add(itemId);
        streamedItemIds.add(`${itemId}:summary`);
      }
      writer.thinking(delta);
      break;
    case "item/reasoning/textDelta":
      if (itemId === "" || !streamedItemIds.has(`${itemId}:summary`)) {
        if (itemId !== "") streamedItemIds.add(itemId);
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

      if (id !== undefined && item?.["type"] === "fileChange") {
        fileSnapshots.set(id, snapshotFiles(item, nonEmpty(item["cwd"]) ?? cwd));
      }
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

      writer.usage({
        input: Math.max(0, input - cached),
        output: num(last?.["outputTokens"]),
        cache_read: cached,
        cache_write: num(last?.["cacheWriteInputTokens"]),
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
  } else {
    const tool = extractToolCall(item);
    const snapshot = view.fileSnapshots.get(id);

    if (tool === undefined) return;
    writer.tool({ id, ...tool });
    writer.toolResult(id, {
      ...buildToolResult(item),
      edits:
        snapshot === undefined || str(item["status"]) !== "completed"
          ? []
          : readFileChangeEdits(item, nonEmpty(item["cwd"]) ?? cwd, snapshot),
    });
  }
}
