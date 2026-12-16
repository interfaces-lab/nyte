import { Type } from "typebox";
import type { Static } from "typebox";
import { persisted } from "../lib/persisted.ts";

const STORAGE_KEY = "nyte.desktop.changes-viewed.v1";

const MAX_FILES_PER_REPOSITORY = 500;

const REPOSITORY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const viewedMarkSchema = Type.Object(
  { digest: Type.String(), at: Type.Number() },
  { additionalProperties: false },
);

const changesViewedSchema = Type.Record(
  Type.String(),
  Type.Object(
    { touchedAt: Type.Number(), files: Type.Record(Type.String(), viewedMarkSchema) },
    { additionalProperties: false },
  ),
);

type ViewedMark = Static<typeof viewedMarkSchema>;

type ChangesViewed = Static<typeof changesViewedSchema>;

export type ViewedState = "unviewed" | "viewed" | "changed" | "unknown";

interface ViewedFile {
  readonly path: string;
  readonly digest: string;
}

const EMPTY_VIEWED: ChangesViewed = {};

class ChangesViewedStore {
  private readonly storage = persisted(STORAGE_KEY, changesViewedSchema, EMPTY_VIEWED);
  private viewed: ChangesViewed = prune(this.storage.get());

  getSnapshot = (): ChangesViewed => this.viewed;

  subscribe = this.storage.subscribe;

  markAllViewed(root: string, files: readonly ViewedFile[]): void {
    const marked = this.viewed[root]?.files;
    const pending = files.filter((file) => marked?.[file.path]?.digest !== file.digest);

    if (pending.length === 0) return;
    const at = Date.now();
    const next = { ...marked };

    for (const file of pending) next[file.path] = { digest: file.digest, at };
    this.commit(root, next);
  }

  clearViewed(root: string, path: string): void {
    this.clearAllViewed(root, [path]);
  }

  clearAllViewed(root: string, paths: readonly string[]): void {
    const current = this.viewed[root];

    if (current === undefined) return;
    const marked = paths.filter((path) => current.files[path] !== undefined);

    if (marked.length === 0) return;
    const files = { ...current.files };

    for (const path of marked) delete files[path];
    this.commit(root, files);
  }

  private commit(root: string, files: Record<string, ViewedMark>): void {
    const entries = Object.entries(files);

    const bounded =
      entries.length <= MAX_FILES_PER_REPOSITORY
        ? files
        : Object.fromEntries(
            entries
              .toSorted(([, left], [, right]) => right.at - left.at)
              .slice(0, MAX_FILES_PER_REPOSITORY),
          );

    this.viewed = prune({ ...this.viewed, [root]: { touchedAt: Date.now(), files: bounded } });
    this.storage.set(this.viewed);
  }
}

function prune(viewed: ChangesViewed): ChangesViewed {
  const oldest = Date.now() - REPOSITORY_RETENTION_MS;

  const kept = Object.entries(viewed).filter(
    ([, repository]) => repository.touchedAt >= oldest && Object.keys(repository.files).length > 0,
  );

  return kept.length === Object.keys(viewed).length ? viewed : Object.fromEntries(kept);
}

export const changesViewed = new ChangesViewedStore();
