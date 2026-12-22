import { Type } from "typebox";
import { persisted } from "../lib/persisted.ts";

interface SavedView {
  readonly width: number;
  readonly maximized: boolean;
}

export interface ViewMemory {
  readonly read: (folder: string) => SavedView | undefined;
  readonly write: (folder: string, view: SavedView) => void;
}

const REMEMBERED_FOLDERS = 50;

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

export const NO_MEMORY: ViewMemory = {
  read: () => undefined,
  write: () => undefined,
};
