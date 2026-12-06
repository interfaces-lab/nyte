import { Type } from "typebox";
import type { Static } from "typebox";
import { localArea, readStored, writeStored } from "../lib/storage.ts";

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

export function patchDigest(patch: string): string {
  let low = 0x81_1c_9d_c5;
  let high = 0x01_00_01_93;

  for (let index = 0; index < patch.length; index += 1) {
    const code = patch.charCodeAt(index);
    low = Math.imul(low ^ code, 0x01_00_01_93);
    high = Math.imul(high ^ (code + index), 0x85_eb_ca_6b);
  }

  const part = (value: number): string => (value >>> 0).toString(16).padStart(8, "0");

  return `${part(low)}${part(high)}:${patch.length.toString(16)}`;
}

class ChangesViewedStore {
  private readonly storage = localArea();
  private readonly listeners = new Set<() => void>();
  private viewed: ChangesViewed = prune(
    readStored(this.storage, STORAGE_KEY, changesViewedSchema, {}),
  );

  getSnapshot = (): ChangesViewed => this.viewed;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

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

    for (const listener of this.listeners) listener();
    writeStored(this.storage, STORAGE_KEY, this.viewed);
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
