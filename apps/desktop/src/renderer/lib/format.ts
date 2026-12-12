import type { ChatsRow, ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import type { TaskState } from "../shared/task-mark.tsx";

const MONTH_DAY = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

export function formatTimeAgo(timestamp: number, now: number): string {
  const elapsed = Math.max(0, now - timestamp);
  const minutes = Math.floor(elapsed / 60_000);

  if (minutes < 1) return "now";
  if (minutes < 60) return `${String(minutes)}m`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)}h`;

  const days = Math.floor(hours / 24);
  if (days < 7) return `${String(days)}d`;

  return MONTH_DAY.format(timestamp);
}

export function replyAge(timestamp: number, now: number): string {
  const elapsed = Math.max(0, now - timestamp);
  const minutes = Math.floor(elapsed / 60_000);

  if (minutes < 1) return "just now";
  if (minutes < 60) return `${String(minutes)}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)}h ago`;

  const days = Math.floor(hours / 24);
  if (days < 7) return `${String(days)}d ago`;

  return MONTH_DAY.format(timestamp);
}

/** Formats a duration in whole seconds and minutes, never below 1s: "19s", "2m", "2m 5s". */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${String(totalSeconds)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${String(minutes)}m` : `${String(minutes)}m ${String(seconds)}s`;
}

export function basename(path: string): string {
  const trimmed = path.replace(/[/\\]+$/u, "");
  return trimmed.split(/[/\\]/u).at(-1) ?? trimmed;
}

export function folderBasename(folder: string | undefined): string | undefined {
  if (folder === undefined) return undefined;
  const trimmed = folder.trim().replaceAll(/[/\\]+$/gu, "");
  if (trimmed.length === 0) return folder.trim().length > 0 ? "/" : undefined;
  return trimmed.split(/[/\\]/u).at(-1) ?? trimmed;
}

export function chatDisplayTitle(chat: Pick<ChatsRow, "title"> | undefined): string {
  const trimmed = chat?.title.trim() ?? "";
  return trimmed.length > 0 ? trimmed : "New Chat";
}

export function runIsActive(run: ChatsRunView | undefined): boolean {
  const status = run?.status;
  return (
    status === "queued" ||
    status === "running" ||
    status === "stopping" ||
    status === "unresponsive"
  );
}

export function taskStateForChat(chat: ChatsRow, blockedChatIds?: ReadonlySet<IdChat>): TaskState {
  if (blockedChatIds?.has(chat.id) === true || (chat.waiting ?? 0) > 0) return "waiting";
  switch (chat.status) {
    case "queued":
    case "running":
    case "stopping":
    case "unresponsive":
      return "working";
    case "failed":
      return "failed";
    case "stopped":
    case "completed":
    case undefined:
      return "done";
  }
}

export function parseTimestampMs(iso: string | undefined): number {
  if (iso === undefined || iso === "") return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}
