import type { FileTree, FileTreeDropResult } from "@nyte-ai/ui/trees";
import { toast } from "@nyte-ai/ui/toast";
import { errorMessage } from "../../shared/error-message.ts";

/** An entry a drop moved, as paths without a trailing `/`. */
interface DroppedMove {
  readonly from: string;
  readonly to: string;
}

/**
 * Saves the moves Pierre already made in the tree for a drop. It calls `save` for one move at a
 * time, with whether the entry is a file or a folder. When `save` throws, it stops, moves the rows
 * it didn't save back, and names them in an error toast. Returns the moves that were saved.
 */
export async function saveDrop(
  model: FileTree,
  event: FileTreeDropResult,
  save: (move: DroppedMove, entryKind: "file" | "folder") => Promise<unknown>,
): Promise<readonly DroppedMove[]> {
  const folder = event.target.kind === "directory" ? (event.target.directoryPath ?? "") : "";

  const moves = event.draggedPaths
    .map((path) => ({ path, to: `${folder}${path.slice(bare(path).lastIndexOf("/") + 1)}` }))
    .filter((move) => move.to !== move.path);

  const saved: DroppedMove[] = [];

  for (const [index, move] of moves.entries()) {
    const entry = { from: bare(move.path), to: bare(move.to) };

    try {
      await save(entry, move.path.endsWith("/") ? "folder" : "file");
      saved.push(entry);
    } catch (cause: unknown) {
      const left = moves.slice(index);

      for (const back of left) model.move(back.to, back.path);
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
  /** Whether a drag is under way and updates wait for it to end. */
  readonly held: boolean;
  /**
   * Starts a hold that ends on its own once the drag does: a tick after the window sees `drop` or
   * `dragend`, so Pierre's own handlers finish first. Chromium sends no pointer events during a
   * native drag, so a pointer move with no button down also ends it, for a drag whose source row
   * scrolled out and unmounted before its `dragend`.
   */
  hold(): void;
  /** Runs `flush` once when the hold ends, in place of any given before. Runs it at once when nothing is held. */
  afterDrag(flush: () => void): void;
  /** Stops listening and forgets what was waiting, without running it. */
  dispose(): void;
}

/** Makes a {@link DragHold}. It listens on the window only while a hold is on. */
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
