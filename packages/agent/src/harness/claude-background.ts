import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import type { ChatsOutcome, ChatsWrite, IdChat } from "@nyte-ai/sdk/server";
import { nonEmpty, parseJson, record, records } from "../read.ts";
import type { Json } from "../read.ts";
import { readToolEdits } from "./claude-edits.ts";
import type { BackgroundReport, SessionEvents, SubagentChat } from "./harness.ts";

interface Subagent {
  readonly id: string;
  readonly call: string | undefined;
  readonly parent: string | undefined;
  readonly title: string;
  readonly chat: SubagentChat | undefined;
  readonly transcript: (() => Json[]) | undefined;
  edits: ChatsWrite[];
  background: boolean;
  live: boolean;
  said: string | undefined;
}

interface Task {
  readonly kind: BackgroundReport["kind"];
  readonly title: string;
  readonly owner: string | undefined;
  readonly agents: Map<string, Json>;
  live: boolean;
}

/** Something that worked in the background and ended, which Claude then answers by itself. */
export interface Finished {
  readonly kind: "subagent" | BackgroundReport["kind"];
  readonly title: string;
  readonly text: string;
  readonly outcome: ChatsOutcome;
  readonly edits: ChatsWrite[];
  readonly child: Promise<IdChat | undefined> | undefined;
}

export interface ClaudeBackground {
  /** Whether anything works on after the call that started it was answered. */
  readonly working: boolean;
  system(sent: Json): void;
  message(sent: Json): void;
  toolUsed(hook: Json): void;
  subagentStopped(hook: Json): void;
  /** What the result of a call of Claude's own says of the subagent or workflow it started. */
  answered(call: string, output: Json | undefined): Pick<Finished, "edits" | "child"> | undefined;
  takeFinished(): Finished[];
  endAll(error: string): void;
}

const ENDS = {
  completed: { outcome: "ok", state: "done" },
  failed: { outcome: "error", state: "error" },
  killed: { outcome: "stopped", state: undefined },
  stopped: { outcome: "stopped", state: undefined },
} as const;

type End = (typeof ENDS)[keyof typeof ENDS];

const END_BY_STATUS = new Map<unknown, End>(Object.entries(ENDS));

/** Follows what Claude Code has working outside its own turns, from what it reports of each. */
export function trackBackground(options: {
  readonly cwd: string;
  readonly events: SessionEvents | undefined;
  readonly write: (chat: SubagentChat, sent: Json, edits: (call: string) => ChatsWrite[]) => void;
}): ClaudeBackground {
  const { cwd, events, write } = options;
  const subagents = new Map<string, Subagent>();
  const tasks = new Map<string, Task>();
  const transcripts = new Map<string, string>();
  const editsByCall = new Map<string, ChatsWrite[]>();
  let listed: ReadonlySet<string> = new Set();
  let finished: Finished[] = [];

  const takeCallEdits = (call: string): ChatsWrite[] => {
    const made = editsByCall.get(call) ?? [];

    editsByCall.delete(call);

    return made;
  };

  const show = (subagent: Subagent, sent: Json): void => {
    if (!subagent.live || subagent.chat === undefined) return;
    for (const block of records(record(sent["message"])?.["content"])) {
      if (sent["type"] === "assistant" && block["type"] === "text") {
        subagent.said = nonEmpty(block["text"]) ?? subagent.said;
      }
    }
    write(subagent.chat, sent, takeCallEdits);
  };

  const start = (
    id: string,
    from: Pick<Subagent, "call" | "parent" | "title" | "background" | "transcript"> & {
      readonly task: string;
    },
  ): void => {
    const { task, ...started } = from;

    subagents.set(id, {
      ...started,
      id,
      chat: events?.subagent(id, { ...started, task }),
      edits: [],
      live: true,
      said: undefined,
    });
  };

  const endSubagent = (subagent: Subagent, end: End, error?: string): void => {
    if (!subagent.live) return;
    for (const sent of subagent.transcript?.() ?? []) show(subagent, sent);
    subagent.live = false;
    const failed = end.outcome === "ok" ? undefined : (error ?? "It ended before it finished.");

    subagent.chat?.end({ error: failed, told: true });
    const parent = subagent.parent === undefined ? undefined : subagents.get(subagent.parent);

    if (parent?.live === true) parent.edits.push(...subagent.edits.splice(0));
  };

  const followWorkflow = (id: string, task: Task, sent: Json): void => {
    for (const agent of records(sent["workflow_progress"])) {
      const agentId = nonEmpty(agent["agentId"]);

      if (agent["type"] !== "workflow_agent" || agentId === undefined) continue;
      task.agents.set(agentId, agent);
      const label = nonEmpty(agent["label"]) ?? "Agent";
      const phase = nonEmpty(agent["phaseTitle"]);

      if (!subagents.has(agentId) && agent["startedAt"] !== undefined) {
        start(agentId, {
          call: undefined,
          parent: undefined,
          title: phase === undefined ? label : `${phase}: ${label}`,
          task: nonEmpty(agent["promptPreview"]) ?? label,
          background: false,
          transcript: followTranscript(() => {
            const folder = transcripts.get(id);

            return folder === undefined ? undefined : path.join(folder, `agent-${agentId}.jsonl`);
          }),
        });
      }
      const subagent = subagents.get(agentId);

      if (subagent === undefined) continue;
      for (const said of subagent.transcript?.() ?? []) show(subagent, said);
      if (agent["state"] === "done") endSubagent(subagent, ENDS.completed);
      else if (agent["state"] === "error") {
        endSubagent(subagent, ENDS.failed, nonEmpty(agent["error"]));
      }
    }
  };

  const reportTask = (id: string, task: Task, state: BackgroundReport["state"]): void => {
    const agents = [...task.agents.values()];
    const done = agents.filter((agent) => agent["state"] === "done").length;

    events?.background(id, {
      kind: task.kind,
      state,
      title: task.title,
      msg:
        agents.length === 0
          ? undefined
          : `${done} of ${agents.length} ${agents.length === 1 ? "agent" : "agents"} done`,
    });
  };

  const endTask = (id: string, task: Task, end: End, summary: string | undefined): void => {
    if (!task.live) return;
    task.live = false;
    for (const agentId of task.agents.keys()) {
      const subagent = subagents.get(agentId);

      if (subagent !== undefined) endSubagent(subagent, ENDS.stopped);
    }
    if (end.state === undefined) events?.background(id, undefined);
    else reportTask(id, task, end.state);
    if (task.owner !== undefined) return;
    const answers = [...task.agents.values()].flatMap((agent) => {
      const said = subagents.get(nonEmpty(agent["agentId"]) ?? "")?.said;
      const answer = said ?? nonEmpty(agent["resultPreview"]);

      return answer === undefined ? [] : [`${nonEmpty(agent["label"]) ?? "Agent"}: ${answer}`];
    });

    finished.push({
      kind: task.kind,
      title: task.title,
      text: answers.length === 0 ? (summary ?? "") : answers.join("\n\n"),
      outcome: end.outcome,
      edits: [...task.agents.keys()].flatMap(
        (agent) => subagents.get(agent)?.edits.splice(0) ?? [],
      ),
      child: undefined,
    });
  };

  const list = (sent: Json): void => {
    const now = records(sent["tasks"]).filter((task) => task["ambient"] !== true);

    listed = new Set(now.flatMap((task) => nonEmpty(task["task_id"]) ?? []));
    for (const task of now) {
      const id = nonEmpty(task["task_id"]);

      if (id === undefined || task["task_type"] === "local_agent") continue;
      if (tasks.get(id)?.live === true) continue;
      const added: Task = {
        kind: task["task_type"] === "local_workflow" ? "workflow" : "command",
        title: nonEmpty(task["description"]) ?? "Background work",
        owner: nonEmpty(task["parent_task_id"]),
        agents: new Map(),
        live: true,
      };

      tasks.set(id, added);
      reportTask(id, added, "working");
    }
    for (const [id, task] of tasks) {
      if (!listed.has(id)) endTask(id, task, ENDS.stopped, undefined);
    }
    for (const subagent of subagents.values()) {
      if (listed.has(subagent.id)) subagent.background = true;
    }
  };

  return {
    get working() {
      return (
        listed.size > 0 ||
        subagents.values().some((subagent) => subagent.live && subagent.background)
      );
    },

    system(sent) {
      if (sent["subtype"] === "background_tasks_changed") {
        list(sent);

        return;
      }
      const id = nonEmpty(sent["task_id"]);

      if (id === undefined) return;
      const subagent = subagents.get(id);
      const task = tasks.get(id);

      switch (sent["subtype"]) {
        case "task_started":
          if (sent["task_type"] !== "local_agent" || sent["ambient"] === true) return;
          if (subagent?.live === true) return;
          start(id, {
            call: nonEmpty(sent["tool_use_id"]),
            parent: nonEmpty(sent["parent_task_id"]),
            title: nonEmpty(sent["description"]) ?? "Subagent",
            task: nonEmpty(sent["prompt"]) ?? nonEmpty(sent["description"]) ?? "Subagent",
            background: sent["is_backgrounded"] === true,
            transcript: undefined,
          });
          break;
        case "task_progress":
          if (task?.live !== true) return;
          followWorkflow(id, task, sent);
          reportTask(id, task, "working");
          break;
        case "task_updated": {
          const patch = record(sent["patch"]);

          if (subagent !== undefined && patch?.["is_backgrounded"] === true) {
            subagent.background = true;
          }
          break;
        }
        case "task_notification": {
          const end = END_BY_STATUS.get(sent["status"]) ?? ENDS.completed;
          const summary = nonEmpty(sent["summary"]);

          if (task !== undefined) {
            followWorkflow(id, task, sent);
            endTask(id, task, end, summary);
          }
          if (subagent?.live !== true) return;
          const { background, parent } = subagent;

          endSubagent(subagent, end, summary);
          if (!background || (parent !== undefined && subagents.has(parent))) return;
          finished.push({
            kind: "subagent",
            title: subagent.title,
            text: summary ?? subagent.said ?? "",
            outcome: end.outcome,
            edits: subagent.edits.splice(0),
            child: subagent.chat?.opened,
          });
          break;
        }
      }
    },

    message(sent) {
      const id = nonEmpty(sent["agent_id"]);
      const call = nonEmpty(sent["parent_tool_use_id"]);
      const subagent =
        (id === undefined ? undefined : subagents.get(id)) ??
        [...subagents.values()].findLast((known) => known.call === call);

      if (subagent !== undefined) show(subagent, sent);
    },

    toolUsed(hook) {
      const subagent = subagents.get(nonEmpty(hook["agent_id"]) ?? "");
      const call = nonEmpty(hook["tool_use_id"]);
      const output = record(hook["tool_response"]);

      if (subagent === undefined || call === undefined || output === undefined) return;
      const made = readToolEdits(output, cwd);

      if (made.length === 0) return;
      editsByCall.set(call, made);
      subagent.edits.push(...made);
    },

    subagentStopped(hook) {
      const subagent = subagents.get(nonEmpty(hook["agent_id"]) ?? "");

      if (subagent?.transcript === undefined || !subagent.live) return;
      for (const sent of subagent.transcript()) show(subagent, sent);
      const last = nonEmpty(hook["last_assistant_message"]);

      if (last !== undefined && subagent.said?.trim() !== last.trim()) {
        show(subagent, {
          type: "assistant",
          message: { content: [{ type: "text", text: last }] },
        });
      }
    },

    answered(call, output) {
      const workflow = nonEmpty(output?.["taskId"]);
      const folder = nonEmpty(output?.["transcriptDir"]);

      if (workflow !== undefined && folder !== undefined) transcripts.set(workflow, folder);
      const subagent = subagents.values().find((known) => known.call === call);

      if (subagent === undefined) return undefined;
      const child = subagent.chat?.opened;

      if (output?.["isAsync"] === true) {
        subagent.background = true;

        return { edits: [], child };
      }
      if (!subagent.background) endSubagent(subagent, ENDS.completed);

      return { edits: subagent.live ? [] : subagent.edits.splice(0), child };
    },

    takeFinished() {
      const taken = finished;

      finished = [];

      return taken;
    },

    endAll(error) {
      listed = new Set();
      for (const subagent of subagents.values()) {
        if (!subagent.live) continue;
        subagent.live = false;
        subagent.chat?.end({ error, told: false });
      }
      for (const [id, task] of tasks) {
        if (task.live) events?.background(id, undefined);
        task.live = false;
      }
    },
  };
}

function followTranscript(file: () => string | undefined): () => Json[] {
  let offset = 0;
  let rest = Buffer.alloc(0);

  return () => {
    const name = file();

    if (name === undefined) return [];
    let handle: number;

    try {
      handle = openSync(name, "r");
    } catch {
      return [];
    }

    try {
      const added = Buffer.alloc(Math.max(0, fstatSync(handle).size - offset));
      const read = readSync(handle, added, 0, added.length, offset);

      offset += read;
      const text = Buffer.concat([rest, added.subarray(0, read)]);
      const end = text.lastIndexOf("\n") + 1;

      rest = text.subarray(end);

      return text
        .subarray(0, end)
        .toString("utf8")
        .split("\n")
        .flatMap((line): Json[] => {
          const sent = parseJson(line);

          return sent === undefined ? [] : [sent];
        })
        .filter((line) => line["type"] === "assistant" || line["type"] === "user");
    } finally {
      closeSync(handle);
    }
  };
}
