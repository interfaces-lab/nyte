import { stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, sep } from "node:path";
import type { ShellApp } from "../shared/bridge-contract.ts";
import { errorMessage } from "../shared/error-message.ts";

export interface OpenedPath {
  readonly path: string;
  readonly folder: boolean;
}

/** What an opened path shows: the folder, and the file to open in it when the path was a file. */
export interface OpenedItem {
  readonly folder: string;
  readonly file?: string;
}

interface Pending {
  readonly app: ShellApp;
  readonly item: OpenedItem;
}

/**
 * Opens what the OS hands the app, from Finder's Open With, a double-click, a drop on the Dock icon
 * or `open -a`, in the app the owner chose when it arrived. In Nyte each folder starts a new chat
 * in it, in the frontmost window, and a file starts one in its folder. In Nyte Code a folder opens
 * in a Code window, and a file opens in the editor of one on its folder. Paths wait until a window
 * can take them.
 */
export function createOpenWith(options: {
  /** The app opened paths go to now. */
  route: () => ShellApp;
  /** Hands the folder to a Nyte window that is ready for it; false when none is. */
  send: (folder: string) => boolean;
  /** Opens a Nyte window when none is open; it says `ready` once it can take a folder. */
  open: () => void;
  /** Shows the item in Nyte Code; false while Code windows can't open yet. */
  code: (item: OpenedItem) => boolean;
  failed: (path: string, message: string) => void;
}) {
  const pending: Pending[] = [];
  let asked = false;
  let opening = Promise.resolve();

  const flush = (): void => {
    const waiting = pending
      .splice(0)
      .filter(
        ({ app, item }) => !(app === "code" ? options.code(item) : options.send(item.folder)),
      );

    pending.push(...waiting);
    if (waiting.some((entry) => entry.app === "nyte")) options.open();
  };

  const openPath = async (path: string): Promise<void> => {
    const stats = await stat(path);

    pending.push({ app: options.route(), item: openedItem({ path, folder: stats.isDirectory() }) });
    flush();
  };

  return {
    add(path: string): void {
      asked = true;
      opening = opening.then(() =>
        openPath(path).catch((cause: unknown) => options.failed(path, errorMessage(cause))),
      );
    },
    ready: flush,
    asked: (): boolean => asked,
  };
}

export function openedFolder(opened: OpenedPath): string {
  return opened.folder ? opened.path : dirname(opened.path);
}

export function openedItem(opened: OpenedPath): OpenedItem {
  return opened.folder
    ? { folder: opened.path }
    : { folder: dirname(opened.path), file: opened.path };
}

/** `file`'s path inside `folder`, or nothing when it is outside it or is the folder itself. */
export function pathInside(folder: string, file: string): string | undefined {
  const inside = relative(folder, file);

  return inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)
    ? undefined
    : inside;
}
