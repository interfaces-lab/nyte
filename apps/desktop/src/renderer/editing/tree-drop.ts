import type { FileTree, FileTreeDropResult } from "@nyte-ai/ui/trees";
import { toast } from "@nyte-ai/ui/toast";
import { errorMessage } from "../../shared/error-message.ts";

interface DroppedMove {
  readonly from: string;
  readonly to: string;
}

/**
 * Saves the moves of a drop. `allow` is asked before any of them is saved, and false puts every row
 * back, but for one that a listing put back while it was asked.
 */
export async function saveDrop(
  model: FileTree,
  event: FileTreeDropResult,
  save: (move: DroppedMove, entryKind: "file" | "folder") => Promise<unknown>,
  allow?: (
    moves: readonly (DroppedMove & { readonly entryKind: "file" | "folder" })[],
  ) => Promise<boolean>,
): Promise<readonly DroppedMove[]> {
  const folder = event.target.kind === "directory" ? (event.target.directoryPath ?? "") : "";

  const moves = event.draggedPaths
    .map((path) => ({ path, to: `${folder}${path.slice(bare(path).lastIndexOf("/") + 1)}` }))
    .filter((move) => move.to !== move.path);

  const putBack = (left: typeof moves): void => {
    for (const back of left) {
      if (model.getItem(back.to) !== null) model.move(back.to, back.path);
    }
  };

  if (
    allow !== undefined &&
    !(await allow(
      moves.map(({ path, to }) => ({
        from: bare(path),
        to: bare(to),
        entryKind: path.endsWith("/") ? "folder" : "file",
      })),
    ))
  ) {
    putBack(moves);

    return [];
  }

  const saved: DroppedMove[] = [];

  for (const [index, move] of moves.entries()) {
    const entry = { from: bare(move.path), to: bare(move.to) };

    try {
      await save(entry, move.path.endsWith("/") ? "folder" : "file");
      saved.push(entry);
    } catch (cause: unknown) {
      const left = moves.slice(index);

      putBack(left);
      toast.add({
        type: "error",
        title: `Couldn't move ${left.length === 1 ? bare(move.path) : `${String(left.length)} items`}`,
        description: errorMessage(cause),
      });
      break;
    }
  }

  return saved;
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

function bare(path: string): string {
  return path.replace(/\/$/u, "");
}
