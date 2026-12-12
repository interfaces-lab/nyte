import type { Connection } from "@nyte-ai/sdk/connect";
import { fileAddress } from "../workbench/paths.ts";
import { applyTextChange, findLanguage } from "./language-types.ts";
import type { TextChange } from "./language-types.ts";

interface Held {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  sent: string | undefined;
  version: number;
  queue: Promise<void>;
}

const ORIGINS = "nyte-desktop-";

const ORIGIN = `${ORIGINS}${Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
  byte.toString(16).padStart(2, "0"),
).join("")}`;

const held = new Map<string, Held>();

function documentKey(folder: string, path: string): string {
  return `${folder}\n${path}`;
}

function entryFor(connection: Connection, folder: string, path: string): Held {
  const key = documentKey(folder, path);
  const found = held.get(key);

  if (found !== undefined) return found;
  const made: Held = {
    connection,
    folder,
    path,
    sent: undefined,
    version: 0,
    queue: Promise.resolve(),
  };
  held.set(key, made);

  return made;
}

async function send(entry: Held, text: string, changes: readonly TextChange[] | undefined) {
  if (entry.sent === text) return;
  const address = fileAddress(entry.path, entry.folder);
  const previous = entry.sent;

  const ranged =
    changes !== undefined &&
    previous !== undefined &&
    changes.reduce(applyTextChange, previous) === text;

  const change = async (version: number, whole: boolean) =>
    entry.connection.call("documents.change", {
      ...address,
      version,
      origin: ORIGIN,
      changes:
        whole || !ranged
          ? [{ text }]
          : changes.map((each) => ({
              text: each.text,
              ...(each.range === null
                ? {}
                : {
                    range: {
                      start: {
                        line: each.range.start.line,
                        character: each.range.start.utf16Column,
                      },
                      end: { line: each.range.end.line, character: each.range.end.utf16Column },
                    },
                  }),
            })),
    });

  try {
    const version =
      previous === undefined
        ? (await entry.connection.call("documents.read", address)).version
        : entry.version;

    entry.version = (await change(version, previous === undefined)).version;
    entry.sent = text;
  } catch {
    const read = await entry.connection.call("documents.read", address);

    entry.version = (await change(read.version, true)).version;
    entry.sent = text;
  }
}

/**
 * Shows the server's language servers the editors' unsaved text, which the old host took with
 * `language.open` and `language.change`. The new server serves language features from a file's
 * text "as its editors share it", its documents: while a buffer has unsaved changes its text goes
 * into the file's document with `documents.change`, an edit at a time, and once the buffer is
 * saved or discarded `documents.reload` hands the document back to the file. Each file's sends go
 * in order; `ready` waits for a folder's, so a request sees the text the editor shows.
 */
export const languageDocuments = {
  /** Records the text of a buffer with unsaved changes; `changes` made it from the text sent last, as LSP orders them. */
  edited(
    connection: Connection,
    folder: string,
    path: string,
    text: string,
    changes?: readonly TextChange[],
  ): void {
    if (findLanguage(path) === null) return;
    const entry = entryFor(connection, folder, path);

    entry.queue = entry.queue.then(() => send(entry, text, changes)).catch(() => undefined);
  },

  /** Hands the file's document back to the disk once its buffer holds what the file does. */
  settled(folder: string, path: string): void {
    const entry = held.get(documentKey(folder, path));

    if (entry === undefined) return;
    entry.queue = entry.queue
      .then(async () => {
        if (entry.sent === undefined) return;
        entry.sent = undefined;
        await entry.connection.call("documents.reload", fileAddress(path, folder));
      })
      .catch(() => undefined);
  },

  /**
   * Hands a file's document back to the disk when an editor of this app left unsaved text in it and
   * is gone, as when the window reloaded, so its language server reads the file again.
   */
  opened(connection: Connection, folder: string, path: string): void {
    if (findLanguage(path) === null) return;
    const entry = entryFor(connection, folder, path);
    const address = fileAddress(path, folder);

    entry.queue = entry.queue
      .then(async () => {
        if (entry.sent !== undefined) return;
        const shared = await connection.call("documents.read", address);

        if (
          shared.dirty === true &&
          shared.origin?.startsWith(ORIGINS) === true &&
          shared.origin !== ORIGIN
        ) {
          await connection.call("documents.reload", address);
        }
      })
      .catch(() => undefined);
  },

  /** Waits until every text sent for the folder's files has arrived. */
  async ready(folder: string): Promise<void> {
    await Promise.all(
      [...held.values()].flatMap((entry) => (entry.folder === folder ? [entry.queue] : [])),
    );
  },
};
