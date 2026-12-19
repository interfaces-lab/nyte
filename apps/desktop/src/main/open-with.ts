import { stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, sep } from "node:path";
import type { ShellApp } from "../shared/bridge-contract.ts";
import { errorMessage } from "../shared/error-message.ts";

export interface OpenedPath {
  readonly path: string;
  readonly folder: boolean;
}

/** What an opened path shows: a folder, and the file to open in it when the path was a file. */
export interface OpenedItem {
  /** The folder itself, or the folder that holds the file. */
  readonly folder: string;
  /** The file's absolute path, when the opened path was a file. */
  readonly file?: string;
}

interface Pending {
  readonly app: ShellApp;
  readonly item: OpenedItem;
}

/**
 * Opens the paths the OS hands the app, from Finder's Open With, a double-click, a drop on the Dock
 * icon or `open -a`. Each path goes to the app the person chose at the moment it arrived.
 *
 * In Nyte, a folder starts a new chat in it in the frontmost window, and a file starts one in its
 * folder. In Nyte Code, a folder opens in a Code window, and a file opens in the editor of a window
 * on its folder.
 *
 * Paths wait until a window can take them. Call `add` with each path, and `ready` whenever a window
 * becomes able to take one. `asked` reports whether any path has arrived, so a launch can skip
 * its start window.
 */
export function createOpenWith(options: {
  /** Returns the app that opened paths go to, as the General settings choose. */
  route: () => ShellApp;
  /** Hands the folder to a Nyte window that is ready for it. Returns false when none is. */
  send: (folder: string) => boolean;
  /** Opens a Nyte window when none is open. Call `ready` once that window can take a folder. */
  open: () => void;
  /** Shows the item in Nyte Code. Returns false while Code windows can't open yet. */
  code: (item: OpenedItem) => boolean;
  /** Tells the person that `path` couldn't be opened, and why. */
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

/** Turns an opened path into what it shows: a folder as itself, a file in its folder. */
export function openedItem(opened: OpenedPath): OpenedItem {
  return opened.folder
    ? { folder: opened.path }
    : { folder: dirname(opened.path), file: opened.path };
}

/**
 * Returns the path of `file` relative to `folder`. Returns `undefined` when the file is outside
 * the folder or is the folder itself.
 */
export function pathInside(folder: string, file: string): string | undefined {
  const inside = relative(folder, file);

  return inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)
    ? undefined
    : inside;
}
