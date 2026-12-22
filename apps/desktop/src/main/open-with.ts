import { stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, sep } from "node:path";
import type { ShellApp } from "../shared/bridge-contract.ts";
import { errorMessage } from "../shared/error-message.ts";

export interface OpenedPath {
  readonly path: string;
  readonly folder: boolean;
}

export interface OpenedItem {
  readonly folder: string;
  readonly file?: string;
}

interface Pending {
  readonly app: ShellApp;
  readonly item: OpenedItem;
}

export function createOpenWith(options: {
  route: () => ShellApp;
  send: (item: OpenedItem) => boolean;
  open: () => void;
  code: (item: OpenedItem) => boolean;
  failed: (path: string, message: string) => void;
}) {
  const pending: Pending[] = [];
  let asked = false;
  let opening = Promise.resolve();

  const flush = (): void => {
    const waiting = pending
      .splice(0)
      .filter(({ app, item }) => !(app === "code" ? options.code(item) : options.send(item)));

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

export function openedItem(opened: OpenedPath): OpenedItem {
  return opened.folder
    ? { folder: opened.path }
    : { folder: dirname(opened.path), file: opened.path };
}

export function pathInside(folder: string, file: string): string | undefined {
  const inside = relative(folder, file);

  return inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)
    ? undefined
    : inside;
}
