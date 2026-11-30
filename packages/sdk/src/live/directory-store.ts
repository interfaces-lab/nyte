import { digestIdSet, SESSIONS_LIMIT } from "@nyte-ai/schema";
import type {
  Held,
  ParentFilter,
  SessionId,
  SessionInfo,
  SessionsChange,
  SessionsRead,
} from "@nyte-ai/schema";

export interface DirectorySnapshot {
  readonly ids: readonly SessionId[];
  readonly rows: ReadonlyMap<SessionId, SessionInfo>;
}

export interface DirectoryWindow {
  readonly parents?: ParentFilter;
  readonly pinned?: boolean;
  readonly query?: string;
  readonly limit?: number;
}

export interface DirectoryStore {
  readonly seq: number;
  apply(change: SessionsChange): readonly SessionId[];
  describe(): { readonly seq: number; readonly held: Held };
  resume(read: SessionsRead): void;
  snapshot(): DirectorySnapshot;
}

export function openDirectoryStore(
  read: SessionsRead,
  window: DirectoryWindow = {},
): DirectoryStore {
  const parents = window.parents ?? { kind: "all" };
  const pinned = window.pinned;
  const query = window.query?.toLowerCase();
  const limit = Math.max(1, window.limit ?? SESSIONS_LIMIT);
  const rows = new Map<SessionId, SessionInfo>();
  let ids: readonly SessionId[] = [];
  let described: readonly SessionId[] = [];
  let seq = 0;

  const order = (): void => {
    ids = newest(rows.values(), limit).map((row) => row.id);
  };

  const keep = (row: SessionInfo): void => {
    if (
      (parents.kind === "all" ||
        row.parent === (parents.kind === "roots" ? null : parents.session)) &&
      (pinned === undefined || row.pinned === pinned) &&
      (query === undefined || (row.name?.toLowerCase().includes(query) ?? false))
    ) {
      rows.set(row.id, row);
    } else rows.delete(row.id);
  };

  const resume = (next: SessionsRead): void => {
    seq = next.seq;

    for (const row of next.rows) keep(row);
    const kept = new Set(next.kept === undefined ? next.ids : [...described, ...next.ids]);

    for (const id of rows.keys()) if (!kept.has(id)) rows.delete(id);
    order();
  };

  resume(read);

  return {
    get seq() {
      return seq;
    },
    apply(change) {
      if (change.seq < seq) return [];
      seq = change.seq;
      const table = change.tables.sessions;

      if (table === undefined) return [];

      for (const row of table.upsert) keep(row);

      for (const id of table.drop) rows.delete(id);
      order();

      return [...table.upsert.map((row) => row.id), ...table.drop];
    },
    describe() {
      described = ids;

      return { seq, held: { count: ids.length, digest: digestIdSet(ids) } };
    },
    resume,
    snapshot: () => ({ ids, rows }),
  };
}

function newest(rows: Iterable<SessionInfo>, limit: number): readonly SessionInfo[] {
  const top: SessionInfo[] = [];

  for (const row of rows) {
    const last = top.at(-1);

    if (top.length === limit && last !== undefined && compareRows(row, last) >= 0) continue;
    const at = top.findIndex((placed) => compareRows(row, placed) < 0);
    top.splice(at < 0 ? top.length : at, 0, row);

    if (top.length > limit) top.pop();
  }

  return top;
}

function compareRows(left: SessionInfo, right: SessionInfo): number {
  return right.lastActivityAt - left.lastActivityAt || compareIds(left.id, right.id);
}

function compareIds(left: string, right: string): number {
  if (left === right) return 0;

  return left < right ? -1 : 1;
}
