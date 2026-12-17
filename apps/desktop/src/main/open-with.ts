import { stat } from "node:fs/promises";
import { dirname } from "node:path";
import { errorMessage } from "../shared/error-message.ts";

export interface OpenedPath {
  readonly path: string;
  readonly folder: boolean;
}

/**
 * Opens what the OS hands the app, from Finder's Open With, a drop on the Dock icon or `open -a`:
 * each folder starts a new chat in it, in the frontmost window. A file starts one in its folder.
 * Paths wait until a window can take them.
 */
export function createOpenWith(options: {
  /** Hands the folder to a window that is ready for it; false when none is. */
  send: (folder: string) => boolean;
  /** Opens a window when none is open; it says `ready` once it can take a folder. */
  open: () => void;
  failed: (path: string, message: string) => void;
}) {
  const pending: string[] = [];
  let opening = Promise.resolve();

  const openPath = async (path: string): Promise<void> => {
    const stats = await stat(path);
    const folder = openedFolder({ path, folder: stats.isDirectory() });

    if (!options.send(folder)) {
      pending.push(folder);
      options.open();
    }
  };

  return {
    add(path: string): void {
      opening = opening.then(() =>
        openPath(path).catch((cause: unknown) => options.failed(path, errorMessage(cause))),
      );
    },
    ready(): void {
      for (const folder of pending.splice(0)) {
        if (!options.send(folder)) {
          pending.unshift(folder);

          return;
        }
      }
    },
  };
}

export function openedFolder(opened: OpenedPath): string {
  return opened.folder ? opened.path : dirname(opened.path);
}
