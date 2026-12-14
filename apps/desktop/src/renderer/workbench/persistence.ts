import { Type } from "typebox";
import { persisted } from "../lib/persisted.ts";

/** What a folder's workbench keeps between sittings. */
export interface SavedView {
  readonly width: number;
  readonly maximized: boolean;
}

/** Where a store reads and writes what each folder's workbench keeps. */
export interface ViewMemory {
  readonly read: (folder: string) => SavedView | undefined;
  readonly write: (folder: string, view: SavedView) => void;
}

/** How many folders keep their workbench, most recently changed first. */
export const REMEMBERED_FOLDERS = 50;

const savedViews = persisted(
  "nyte.desktop.workbench-views.v1",
  Type.Array(
    Type.Object({
      folder: Type.String({ minLength: 1 }),
      width: Type.Number({ minimum: 0 }),
      maximized: Type.Boolean(),
    }),
  ),
  [],
);

/** The window's saved workbench views, in local storage. */
export const storedViews: ViewMemory = {
  read: (folder) => savedViews.get().find((entry) => entry.folder === folder),
  write: (folder, view) => {
    const rest = savedViews.get().filter((entry) => entry.folder !== folder);

    savedViews.set(
      [{ folder, width: view.width, maximized: view.maximized }, ...rest].slice(
        0,
        REMEMBERED_FOLDERS,
      ),
    );
  },
};

/** A memory that keeps nothing, for a store that starts fresh. */
export const NO_MEMORY: ViewMemory = {
  read: () => undefined,
  write: () => undefined,
};
