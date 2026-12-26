import type { ActivityRecord, ChatsRow, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import {
  agentActivity,
  chatDisplayTitle,
  failureLine,
  failureNotice,
  findWorkspace,
  formatTimeAgo,
  parseTimestampMs,
  runFailure,
  runIsActive,
} from "@nyte-ai/sdk/view";
import type { ChatMarks, TaskState } from "@nyte-ai/sdk/view";
import { ASKS } from "../activity/activity-story.ts";
import { runState, STATE_PRIORITY } from "../ui/run-state.ts";
import type { RunState } from "../ui/run-state.ts";

const statusLabels: Record<TaskState, string> = {
  waiting: "Needs you",
  retrying: "Retrying",
  working: "Working",
  background: "Working in the background",
  failed: "Failed",
  done: "Ready",
};

export function activityAt(row: ChatsRow): number {
  return parseTimestampMs(row.updated_at);
}

export function sessionSummary(row: ChatsRow, mark: TaskState, stale: boolean) {
  const state = runState(mark);
  const label = mark === "done" ? "Finished" : statusLabels[mark];
  const title = chatDisplayTitle(row);

  if (stale && (state === "working" || state === "retrying")) {
    return { title, state: "stale" as const, label: `Last seen ${label.toLowerCase()}` };
  }

  return { title, state, label };
}

export interface SessionDetail {
  readonly text: string;
  readonly tone: "secondaryLabel" | "tertiaryLabel" | "errorInk" | "warningInk";
}

export function sessionDetail(
  row: ChatsRow,
  mark: TaskState,
  context: {
    readonly ask?: ActivityRecord;
    readonly rows?: readonly Pick<ChatsRow, "id" | "title">[];
    readonly lost?: { readonly since: number; readonly now: number };
  } = {},
): SessionDetail {
  const { state, label } = sessionSummary(row, mark, context.lost !== undefined);

  switch (state) {
    case "needsYou":
      return { text: askWords(context.ask), tone: "secondaryLabel" };
    case "stale": {
      const ago =
        context.lost === undefined ? "now" : formatTimeAgo(context.lost.since, context.lost.now);

      return { text: ago === "now" ? label : `${label} \u00B7 ${ago}`, tone: "secondaryLabel" };
    }
    case "working":
      return {
        text: agentActivity(row.activity, row.folder, context.rows ?? []) ?? label,
        tone: "secondaryLabel",
      };
    case "retrying":
      return { text: label, tone: "warningInk" };
    case "failed": {
      const failure = runFailure(row);

      return {
        text: failure === undefined ? label : failureLine(failureNotice(failure)),
        tone: "errorInk",
      };
    }
    case "finished":
    case "neutral":
      return { text: "Done", tone: "tertiaryLabel" };
  }
}

function askWords(ask: ActivityRecord | undefined): string {
  if (ask === undefined) return "A subagent needs you";
  const kind = ask.kind ?? "question";
  const question = ask.questions?.[0]?.question.trim() ?? "";
  const title = ask.title?.trim() ?? "";

  if (question !== "") return question;

  if (title === "" || kind === "question") return ASKS[kind];

  return kind === "secret" ? `${ASKS.secret}: ${title}` : title;
}

export function workInside(
  chat: ChatsRow,
  rows: readonly ChatsRow[],
  records: readonly ActivityRecord[],
): string {
  const family = new Set([chat.id]);

  for (const id of family) {
    for (const row of rows) if (row.parent === id) family.add(row.id);
  }

  const below = rows.filter((row) => row.id !== chat.id && family.has(row.id) && runIsActive(row));
  const tasks = records.filter(
    ({ state, chat: owner }) => state === "working" && owner !== undefined && family.has(owner),
  );
  const counts = [
    ["subagent", below.filter((row) => row.side !== true).length],
    ["side chat", below.filter((row) => row.side === true).length],
    ["workflow", tasks.filter(({ app }) => app === "subagent").length],
    ["command", tasks.filter(({ app }) => app === "job").length],
  ] as const;
  const parts = [
    ...(runIsActive(chat) ? ["its reply"] : []),
    ...counts.flatMap(([noun, count]) =>
      count === 0 ? [] : [`${String(count)} ${noun}${count === 1 ? "" : "s"}`],
    ),
  ];

  return parts.length < 2 ? parts.join() : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

export function updatedLabel(at: number, now: number, label = "Updated"): string {
  const ago = formatTimeAgo(at, now);

  if (ago === "now") return `${label} just now`;

  return /^\d/u.test(ago) ? `${label} ${ago} ago` : `${label} ${ago}`;
}

export interface FolderRow {
  readonly project: WorkspacesWorkspace;
  readonly status: RunState;
  readonly label: string;
  readonly latest: number;
}

export function foldersByActivity(
  folders: readonly WorkspacesWorkspace[],
  rows: readonly ChatsRow[],
  marks: ChatMarks,
  stale: boolean,
): FolderRow[] {
  const counts = new Map<
    string,
    { total: number; waiting: number; working: number; failed: number; latest: number }
  >();

  for (const row of rows) {
    if (row.archived === true || row.parent !== undefined) continue;
    const id = findWorkspace(row.project ?? row.folder, folders)?.id;

    if (id === undefined) continue;
    const count = counts.get(id) ?? { total: 0, waiting: 0, working: 0, failed: 0, latest: 0 };
    count.total++;
    count.latest = Math.max(count.latest, activityAt(row));
    const state = runState(marks(row));

    if (state === "needsYou") count.waiting++;
    else if (state === "failed") count.failed++;
    else if (state === "working" || state === "retrying") count.working++;
    counts.set(id, count);
  }

  return folders
    .map((project): FolderRow => {
      const count = counts.get(project.id);

      if (!count) return { project, latest: 0, status: "neutral", label: "Idle" };
      const { total, latest, waiting, failed, working } = count;

      if (waiting) {
        const label = waiting === 1 ? "Needs you" : `${String(waiting)} need you`;

        return { project, latest, status: "needsYou", label };
      }

      if (failed) return { project, latest, status: "failed", label: `${String(failed)} failed` };

      if (working) {
        const label = working === 1 ? "Working" : `${String(working)} working`;

        return stale
          ? { project, latest, status: "stale", label: `Last seen ${label.toLowerCase()}` }
          : { project, latest, status: "working", label };
      }

      const label = total === 1 ? "1 chat" : `${String(total)} chats`;

      return { project, latest, status: "finished", label };
    })
    .sort((a, b) => STATE_PRIORITY[a.status] - STATE_PRIORITY[b.status] || b.latest - a.latest);
}
