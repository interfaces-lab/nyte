import type { SessionInfo } from "@nyte-ai/sdk";
import { useState } from "react";
import { sessionMark } from "@nyte-ai/plugin/client/presentation";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { linkMessage, updatedLabel, useLink, useSessions } from "../computers/live.ts";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import { hasRun } from "../chat/view-helpers.ts";

const PAGE = 50;

type SessionListState =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | {
      kind: "ready";
      sessions: readonly SessionInfo[];
      next: number | undefined;
    };

export const statusLabels: Record<TaskState, string> = {
  waiting: "Needs input",
  retrying: "Retrying",
  working: "Working",
  background: "Working in the background",
  failed: "Failed",
  done: "Ready",
};

export function inProgress(session: SessionInfo): boolean {
  const mark = sessionMark(session);

  return mark === "working" || mark === "retrying";
}

/** The Inbox's one rule for an active chat: anything but done, so working, retrying, working in the background, waiting on the person, or failed. */
export function unsettled(session: SessionInfo): boolean {
  return sessionMark(session) !== "done";
}

export function needsInput(session: SessionInfo): boolean {
  return sessionMark(session) === "waiting";
}

export interface ProjectGroup {
  readonly workspace: SessionInfo["workspace"];
  readonly sessions: readonly SessionInfo[];
}

/** Groups by workspace, newest first, with pinned chats at the top of their group. */
export function groupByProject(sessions: readonly SessionInfo[]): readonly ProjectGroup[] {
  const newest = [...sessions].sort(
    (left, right) =>
      Number(right.pinned) - Number(left.pinned) || right.lastActivityAt - left.lastActivityAt,
  );

  const order = [...new Set(newest.map((session) => session.workspace))];

  return order.map((workspace) => ({
    workspace,
    sessions: newest.filter((session) => session.workspace === workspace),
  }));
}

export function rowStatus(session: SessionInfo): string {
  const mark = sessionMark(session);

  if (mark !== "done") return statusLabels[mark];

  return hasRun(session) ? "Finished" : "New";
}

export function formatActivity(at: number, now: number): string {
  const minutes = Math.round((now - at) / 60_000);

  if (minutes < 1) return "Now";

  if (minutes < 60) return `${String(minutes)}m`;
  const hours = Math.round(minutes / 60);

  if (hours < 24) return `${String(hours)}h`;
  const days = Math.round(hours / 24);

  if (days < 7) return `${String(days)}d`;

  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** `visible` is what the screen shows of the loaded sessions; Show more pages on until it shows more or the host has no more. */
export function useSessionList(
  client: ClientConnection,
  search: string,
  visible: (session: SessionInfo) => boolean,
) {
  const [limit, setLimit] = useState(PAGE);
  const [seeking, setSeeking] = useState<number>();
  const needle = search.trim();

  const listed = useSessions(
    client,
    needle === ""
      ? { parents: { kind: "roots" }, limit }
      : { parents: { kind: "roots" }, query: needle, limit },
  );

  const pinned = useSessions(client, {
    parents: { kind: "roots" },
    pinned: true,
    limit: Number.MAX_SAFE_INTEGER,
  })?.sessions;

  const { newerHost } = useHost();
  const health = linkMessage(useLink(client));
  const failure = listed?.freshness.kind === "stale" ? listed.freshness.error : null;
  const current = listed?.sessions;
  const [seen, setSeen] = useState(current);

  if (current !== undefined && current !== seen) setSeen(current);
  const rows = current ?? seen;
  const shown = new Set(rows?.map((session) => session.id));

  const list: SessionListState =
    rows !== undefined
      ? {
          kind: "ready",
          sessions:
            needle === ""
              ? [...rows, ...(pinned ?? []).filter((session) => !shown.has(session.id))]
              : rows,
          next: rows.length >= limit ? limit + PAGE : undefined,
        }
      : health !== undefined
        ? { kind: "failed", message: health }
        : failure !== null
          ? { kind: "failed", message: describeHostError(failure, newerHost) }
          : { kind: "loading" };

  const loading = current === undefined && rows !== undefined;
  const found = list.kind === "ready" ? list.sessions.filter(visible).length : 0;

  if (seeking !== undefined && list.kind === "ready" && !loading) {
    if (found > seeking || list.next === undefined) setSeeking(undefined);
    else setLimit(list.next);
  }

  const more = () => {
    setSeeking(found);
    setLimit((previous) => previous + PAGE);
  };

  return {
    list,
    busy: loading || seeking !== undefined,
    error: rows === undefined ? undefined : health,
    updated: rows === undefined ? undefined : updatedLabel(listed?.freshness),
    refresh: () => client.retry(),
    more,
  };
}
