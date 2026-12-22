import type { ChatsRow, ChatsRunView, IdChat } from "../server/client.ts";
import type { TaskState } from "./task-state.ts";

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
  const age = formatTimeAgo(timestamp, now);
  if (age === "now") return "just now";
  return now - timestamp < 7 * 24 * 60 * 60_000 ? `${age} ago` : age;
}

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

export function runIsActive(run: Pick<ChatsRunView, "status"> | undefined): boolean {
  const status = run?.status;
  return (
    status === "queued" ||
    status === "running" ||
    status === "stopping" ||
    status === "unresponsive"
  );
}

export function taskStateForChat(
  chat: ChatsRow,
  blockedChatIds?: ReadonlySet<IdChat>,
  jobChatIds?: ReadonlySet<IdChat>,
): TaskState {
  if (blockedChatIds?.has(chat.id) === true) return "waiting";
  if (chat.retrying === true) return "retrying";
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
      return jobChatIds?.has(chat.id) === true ? "background" : "done";
  }
}

const TIMESTAMP_CACHE_LIMIT = 4096;
const timestampCache = new Map<string, number>();

export function parseTimestampMs(iso: string | undefined): number {
  if (iso === undefined || iso === "") return 0;
  const cached = timestampCache.get(iso);
  if (cached !== undefined) return cached;
  const parsed = Date.parse(iso);
  const ms = Number.isFinite(parsed) ? parsed : 0;
  if (timestampCache.size >= TIMESTAMP_CACHE_LIMIT) timestampCache.clear();
  timestampCache.set(iso, ms);
  return ms;
}

export function formatTokens(tokens: number): string {
  if (tokens < 1000) return String(Math.round(tokens));

  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(tokens < 10_000 ? 1 : 0)}K`;

  if (tokens < 1_000_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens < 10_000_000 ? 2 : 1)}M`;
  }

  return `${(tokens / 1_000_000_000).toFixed(2)}B`;
}
