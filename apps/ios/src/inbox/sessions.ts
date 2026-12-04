import type { SessionInfo, WorkspaceInfo } from "@nyte-ai/sdk";
import { useEffect, useState } from "react";
import { sessionMark } from "@nyte-ai/plugin/client/presentation";
import type { TaskState } from "@nyte-ai/plugin/client/presentation";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { linkMessage, useLink, useSessions } from "../computers/live.ts";
import { useReachability } from "../computers/network.ts";
import type { ClientConnection, SessionsWindow } from "@nyte-ai/sdk/client";
import { hasRun } from "../chat/view-helpers.ts";
import { workspaceName } from "../composer/workspace-menu.ts";
import type { InboxStatus } from "./inbox-banner.tsx";
import { readInbox, saveInbox } from "./inbox-cache.ts";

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

/**
 * The Inbox's sessions, kept live. `visible` is what the screen shows of the loaded sessions; Show
 * more pages on until it shows more or the host has no more. While a larger page or a new search
 * loads, the window it replaces stays open and live. Until the host answers, the rows saved at the
 * last launch stand in, and every live change of the default list is saved for the next launch.
 */
export function useSessionList(input: {
  readonly client: ClientConnection;
  readonly url: string;
  readonly search: string;
  readonly visible: (session: SessionInfo) => boolean;
  readonly workspaces: readonly WorkspaceInfo[] | undefined;
  readonly now: number;
}) {
  const { client, url, visible, workspaces, now } = input;
  const [limit, setLimit] = useState(PAGE);
  const [seeking, setSeeking] = useState<number>();
  const [saved] = useState(() => readInbox(url));
  const needle = input.search.trim();

  const wanted: SessionsWindow =
    needle === ""
      ? { parents: { kind: "roots" }, limit }
      : { parents: { kind: "roots" }, query: needle, limit };

  const [held, setHeld] = useState(wanted);
  const listed = useSessions(client, wanted);
  const kept = useSessions(client, held);

  if (listed?.sessions !== undefined && JSON.stringify(held) !== JSON.stringify(wanted)) {
    setHeld(wanted);
  }

  const pinned = useSessions(client, {
    parents: { kind: "roots" },
    pinned: true,
    limit: Number.MAX_SAFE_INTEGER,
  })?.sessions;

  const { newerHost } = useHost();
  const link = useLink(client);
  const reachability = useReachability();
  const showing = listed?.sessions !== undefined ? listed : kept;
  const current = showing?.sessions;
  const failure = showing?.freshness.kind === "stale" ? showing.freshness.error : null;
  const rows = current ?? (needle === "" ? saved?.sessions : undefined);
  const shown = new Set(rows?.map((session) => session.id));
  const shownLimit = showing === listed ? limit : (held.limit ?? PAGE);
  const listedRows = listed?.sessions;
  const health = linkMessage(link);

  const status: InboxStatus =
    reachability.kind === "offline"
      ? { kind: "offline" }
      : link.kind === "refused"
        ? { kind: "refused", message: health ?? "" }
        : link.kind === "away"
          ? {
              kind: "away",
              since: link.since,
              retryAt: link.retryAt,
              message: link.reason === "lost" ? undefined : health,
            }
          : link.kind !== "open" || showing === undefined
            ? { kind: "connecting" }
            : failure !== null
              ? {
                  kind: "unreachable",
                  retryAt: undefined,
                  retrying: false,
                  detail: describeHostError(failure, newerHost),
                }
              : showing.freshness.kind === "stale"
                ? { kind: "connecting" }
                : { kind: "live" };

  const live = status.kind === "live";

  // oxlint-disable-next-line nyte-code/no-direct-effect -- saves the live Inbox for the next launch
  useEffect(() => {
    if (!live || needle !== "" || listedRows === undefined) return;
    const ids = new Set(listedRows.map((session) => session.id));

    saveInbox(url, {
      savedAt: Date.now(),
      sessions: [...listedRows, ...(pinned ?? []).filter((session) => !ids.has(session.id))],
      names:
        workspaces === undefined
          ? (saved?.names ?? new Map<string, string>())
          : new Map(workspaces.map((row) => [row.id, workspaceName(row)])),
    });
  }, [live, needle, listedRows, pinned, workspaces, saved, url, now]);

  const list: SessionListState =
    rows !== undefined
      ? {
          kind: "ready",
          sessions:
            needle === ""
              ? [...rows, ...(pinned ?? []).filter((session) => !shown.has(session.id))]
              : rows,
          next: current !== undefined && current.length >= shownLimit ? limit + PAGE : undefined,
        }
      : health !== undefined
        ? { kind: "failed", message: health }
        : failure !== null
          ? { kind: "failed", message: describeHostError(failure, newerHost) }
          : { kind: "loading" };

  const loading = listedRows === undefined && rows !== undefined;
  const found = list.kind === "ready" ? list.sessions.filter(visible).length : 0;

  if (seeking !== undefined && list.kind === "ready" && !loading) {
    if (found > seeking || list.next === undefined) setSeeking(undefined);
    else setLimit(list.next);
  }

  const more = () => {
    setSeeking(found);
    setLimit((previous) => previous + PAGE);
  };

  const updatedAt =
    current === undefined
      ? saved?.savedAt
      : showing?.freshness.kind === "stale"
        ? showing.freshness.since
        : reachability.kind === "offline"
          ? reachability.since
          : undefined;

  return {
    list,
    busy: loading || seeking !== undefined,
    status,
    updatedAt,
    names: saved?.names,
    refresh: () => client.retry(),
    more,
  };
}
