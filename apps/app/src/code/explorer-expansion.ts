import { Type } from "typebox";
import { localArea, readStored, writeStored } from "../lib/storage.ts";

const STORED = Type.Array(Type.String());
const SAVE_DELAY_MS = 250;

export interface ExpansionSource {
  readonly getVisibleCount: () => number;
  readonly getVisibleRows: (
    start: number,
    end: number,
  ) => readonly {
    readonly kind: "directory" | "file";
    readonly path: string;
    readonly isExpanded: boolean;
    readonly flattenedSegments?: readonly { readonly path: string }[];
  }[];
  readonly subscribe: (listener: () => void) => () => void;
}

export interface ExpansionMemory {
  readonly keepOpen: (paths: readonly string[]) => readonly string[];
  readonly attach: (tree: ExpansionSource) => () => void;
  readonly clear: () => void;
}

export function createExpansionMemory(folder: string): ExpansionMemory {
  const key = `nyte:code:explorer-open:${folder}`;
  const open = new Set(readStored(localArea(), key, STORED, []).map(asDirectory));
  let tree: ExpansionSource | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;

  const save = (): void => {
    clearTimeout(timer);
    timer = undefined;
    if (!dirty) return;
    dirty = false;
    writeStored(localArea(), key, [...open].toSorted());
  };

  const mark = (path: string, expanded: boolean): void => {
    const directory = asDirectory(path);

    if (expanded === open.has(directory)) return;
    if (expanded) open.add(directory);
    else open.delete(directory);
    dirty = true;
  };

  const sync = (): void => {
    if (tree === undefined) return;
    const count = tree.getVisibleCount();

    if (count === 0) return;

    for (const row of tree.getVisibleRows(0, count)) {
      if (row.kind !== "directory") continue;
      mark(row.path, row.isExpanded);
      for (const segment of row.flattenedSegments ?? []) mark(segment.path, row.isExpanded);
    }
  };

  return {
    keepOpen(paths) {
      sync();
      const directories = listDirectories(paths);

      for (const directory of open) {
        if (!directories.has(directory)) {
          open.delete(directory);
          dirty = true;
        }
      }
      save();

      return [...open].toSorted();
    },
    attach(next) {
      tree = next;
      const unsubscribe = next.subscribe(() => {
        if (timer !== undefined) return;
        timer = setTimeout(() => {
          sync();
          save();
        }, SAVE_DELAY_MS);
      });

      return () => {
        unsubscribe();
        sync();
        save();
        tree = undefined;
      };
    },
    clear() {
      if (open.size === 0) return;
      open.clear();
      dirty = true;
      save();
    },
  };
}

function asDirectory(path: string): string {
  return path.endsWith("/") ? path : `${path}/`;
}

function listDirectories(paths: readonly string[]): ReadonlySet<string> {
  const directories = new Set<string>();

  for (const path of paths) {
    if (path.endsWith("/")) directories.add(path);
    for (let slash = path.indexOf("/"); slash >= 0; slash = path.indexOf("/", slash + 1)) {
      directories.add(path.slice(0, slash + 1));
    }
  }

  return directories;
}
