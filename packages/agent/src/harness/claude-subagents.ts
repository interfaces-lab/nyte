import type { ChatsOutcome, ChatsWrite } from "@nyte-ai/sdk/server";
import { extractContentText } from "./harness.ts";
import type { SubagentReport } from "./harness.ts";
import { readSubagentEdit } from "./claude-edits.ts";
import { nonEmpty, record, records } from "../read.ts";
import type { Json } from "../read.ts";

interface Subagent {
  readonly task: string;
  // WARNING: a resumed subagent gets a new call ID, while its messages still name the first one.
  readonly call: string | undefined;
  readonly parent: string | undefined;
  title: string;
  background: boolean;
  live: boolean;
  told: boolean;
}

export interface FinishedSubagent {
  readonly title: string;
  readonly text: string;
  readonly outcome: ChatsOutcome;
  readonly edits: ChatsWrite[];
}

export interface SubagentTracker {
  /** Whether a subagent works on after the call that started it was answered. */
  readonly working: boolean;
  system(sent: Json): void;
  message(parentCall: string, sent: Json): void;
  takeEdits(call: string): ChatsWrite[];
  takeFinished(): FinishedSubagent[];
  stopAll(): void;
}

const TASK_ENDS: Readonly<Record<string, "completed" | "failed" | "stopped">> = {
  completed: "completed",
  failed: "failed",
  killed: "stopped",
  stopped: "stopped",
};

const OUTCOMES = { completed: "ok", failed: "error", stopped: "stopped" } as const;

export function trackSubagents(options: {
  readonly cwd: string;
  readonly report: (task: string, report: SubagentReport | undefined) => void;
}): SubagentTracker {
  const { cwd, report } = options;
  const subagents = new Map<string, Subagent>();
  const calls = new Map<string, Json>();
  const edits = new Map<string, ChatsWrite[]>();
  let finished: FinishedSubagent[] = [];

  const takeEdits = (call: string): ChatsWrite[] => {
    const taken = edits.get(call) ?? [];

    edits.delete(call);

    return taken;
  };

  const addEdits = (call: string, added: readonly ChatsWrite[]): void => {
    if (added.length > 0) edits.set(call, [...(edits.get(call) ?? []), ...added]);
  };

  const start = (task: string, sent: Json): void => {
    const known = subagents.get(task);
    const subagent: Subagent = {
      task,
      call: known?.call ?? nonEmpty(sent["tool_use_id"]),
      parent: known?.parent ?? nonEmpty(sent["parent_task_id"]),
      title: nonEmpty(sent["description"]) ?? known?.title ?? "Subagent",
      background: sent["is_backgrounded"] === true,
      live: true,
      told: false,
    };

    subagents.set(task, subagent);
    report(task, { state: "working", title: subagent.title });
  };

  const end = (subagent: Subagent, status: "completed" | "failed" | "stopped"): void => {
    if (!subagent.live) return;
    subagent.live = false;
    report(
      subagent.task,
      status === "stopped"
        ? undefined
        : { state: status === "failed" ? "error" : "done", title: subagent.title },
    );
  };

  const tell = (subagent: Subagent, sent: Json, status: keyof typeof OUTCOMES): void => {
    if (subagent.told || !subagent.background) return;
    subagent.told = true;
    const made = subagent.call === undefined ? [] : takeEdits(subagent.call);
    const parent = subagent.parent === undefined ? undefined : subagents.get(subagent.parent);

    if (parent?.call !== undefined) {
      addEdits(parent.call, made);

      return;
    }
    finished.push({
      title: subagent.title,
      text: nonEmpty(sent["summary"]) ?? "",
      outcome: OUTCOMES[status],
      edits: made,
    });
  };

  return {
    get working() {
      return subagents.values().some((subagent) => subagent.live && subagent.background);
    },

    system(sent) {
      const task = nonEmpty(sent["task_id"]);

      if (task === undefined) return;
      if (sent["subtype"] === "task_started") {
        if (sent["task_type"] === "local_agent" && sent["ambient"] !== true) start(task, sent);

        return;
      }
      const subagent = subagents.get(task);

      if (subagent === undefined) return;
      switch (sent["subtype"]) {
        case "task_progress":
          if (!subagent.live) return;
          report(task, {
            state: "working",
            title: subagent.title,
            msg: nonEmpty(sent["summary"]) ?? nonEmpty(sent["description"]),
          });
          break;
        case "task_updated": {
          const patch = record(sent["patch"]);
          const status = TASK_ENDS[nonEmpty(patch?.["status"]) ?? ""];

          if (patch?.["is_backgrounded"] === true) subagent.background = true;
          if (status !== undefined) end(subagent, status);
          break;
        }
        case "task_notification": {
          const status = TASK_ENDS[nonEmpty(sent["status"]) ?? ""] ?? "completed";

          end(subagent, status);
          tell(subagent, sent, status);
          break;
        }
      }
    },

    message(parentCall, sent) {
      for (const block of records(record(sent["message"])?.["content"])) {
        if (block["type"] === "tool_use") {
          const id = nonEmpty(block["id"]);

          if (id !== undefined) calls.set(id, block);
        } else if (block["type"] === "tool_result") {
          const id = nonEmpty(block["tool_use_id"]);
          const call = id === undefined ? undefined : calls.get(id);

          if (id === undefined || call === undefined) continue;
          calls.delete(id);
          addEdits(parentCall, takeEdits(id));
          if (block["is_error"] === true) continue;
          addEdits(parentCall, readSubagentEdit(call, extractContentText(block["content"]), cwd));
        }
      }
    },

    takeEdits,

    takeFinished() {
      const taken = finished;

      finished = [];

      return taken;
    },

    stopAll() {
      for (const subagent of subagents.values()) end(subagent, "stopped");
    },
  };
}
