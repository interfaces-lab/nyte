import type { FileTreeDropResult } from "@nyte-ai/ui/trees";
import { barePath } from "../workbench/tree-paths.ts";

/** A row a tree has moved, by its paths in the tree, where a folder's end in a slash. */
export interface TreeMove {
  readonly path: string;
  readonly to: string;
}

/** The rows a drop moved. */
export function droppedRows(event: FileTreeDropResult): readonly TreeMove[] {
  const folder = event.target.kind === "directory" ? (event.target.directoryPath ?? "") : "";

  return event.draggedPaths
    .map((path) => ({ path, to: `${folder}${path.slice(barePath(path).lastIndexOf("/") + 1)}` }))
    .filter((move) => move.to !== move.path);
}

/**
 * Holds a tree's path updates while a row is dragged: any add, remove, move or reset ends Pierre's
 * drag, so a file an agent writes mid-drag would drop the user's drag without a word.
 */
export interface DragHold {
  readonly held: boolean;
  /**
   * Chromium sends no pointer events during a native drag, so a pointer move with no button down
   * also ends it, for a drag whose source row scrolled out and unmounted before its `dragend`.
   */
  hold(): void;
  afterDrag(flush: () => void): void;
  dispose(): void;
}

export function createDragHold(): DragHold {
  let held = false;
  let waiting: (() => void) | undefined;
  let stopListening = (): void => undefined;

  const release = (): void => {
    stopListening();
    held = false;
    const flush = waiting;

    waiting = undefined;
    flush?.();
  };

  return {
    get held() {
      return held;
    },
    hold() {
      if (held) return;
      held = true;

      let timer: ReturnType<typeof setTimeout> | undefined;
      const end = (): void => {
        timer ??= setTimeout(release, 0);
      };
      const moved = (event: PointerEvent): void => {
        if (event.buttons === 0) end();
      };

      window.addEventListener("dragend", end);
      window.addEventListener("drop", end);
      window.addEventListener("pointermove", moved);
      stopListening = () => {
        clearTimeout(timer);
        window.removeEventListener("dragend", end);
        window.removeEventListener("drop", end);
        window.removeEventListener("pointermove", moved);
        stopListening = () => undefined;
      };
    },
    afterDrag(flush) {
      if (held) waiting = flush;
      else flush();
    },
    dispose() {
      stopListening();
      held = false;
      waiting = undefined;
    },
  };
}
