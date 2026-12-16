import type { Connection } from "@nyte-ai/sdk/connect";
import { fileAddress } from "../workbench/paths.ts";
import { findLanguage } from "./language-types.ts";
import type { TextChange } from "./language-types.ts";

interface Held {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  sent: boolean;
  version: number | undefined;
  edits: readonly TextChange[];
  whole: boolean;
  text: () => string;
  flushing: boolean;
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
    sent: false,
    version: undefined,
    edits: [],
    whole: false,
    text: () => "",
    flushing: false,
    queue: Promise.resolve(),
  };
  held.set(key, made);

  return made;
}

function wire(change: TextChange) {
  return {
    text: change.text,
    ...(change.range === null
      ? {}
      : {
          range: {
            start: { line: change.range.start.line, character: change.range.start.utf16Column },
            end: { line: change.range.end.line, character: change.range.end.utf16Column },
          },
        }),
  };
}

async function flush(entry: Held): Promise<void> {
  const address = fileAddress(entry.path, entry.folder);
  let retried = false;

  while (entry.whole || entry.edits.length > 0) {
    const changes = entry.whole || !entry.sent ? [{ text: entry.text() }] : entry.edits.map(wire);

    entry.whole = false;
    entry.edits = [];

    try {
      entry.version = (
        await entry.connection.call("documents.change", {
          ...address,
          version: entry.version ?? 1,
          origin: ORIGIN,
          changes,
        })
      ).version;
      entry.sent = true;
      retried = false;
    } catch {
      if (retried) return;
      retried = true;
      entry.sent = false;
      entry.whole = true;
      entry.version = (await entry.connection.call("documents.read", address)).version;
    }
  }
}

/**
 * Shows the server's language servers the editors' unsaved text, which the old host took with
 * `language.open` and `language.change`. The new server serves language features from a file's
 * text "as its editors share it", its documents: while a buffer has unsaved changes its edits go
 * into the file's document with `documents.change`, and once the buffer is saved or discarded
 * `documents.reload` hands the document back to the file. Each file's changes go in order, one
 * call at a time: the edits made while one is out go together in the next, and the first after
 * the document held the file's own text is the whole text, as is one the server refused. `ready`
 * waits for a folder's, so a request sees the text the editor shows.
 */
export const languageDocuments = {
  /**
   * Records an edit to a buffer with unsaved changes: `changes` made its text from the one before,
   * as LSP orders them, and undefined means the whole text changed. `text` reads the buffer's text.
   */
  edited(
    connection: Connection,
    folder: string,
    path: string,
    text: () => string,
    changes: readonly TextChange[] | undefined,
  ): void {
    if (findLanguage(path) === null) return;
    const entry = entryFor(connection, folder, path);

    entry.text = text;

    if (changes === undefined) entry.whole = true;
    else entry.edits = [...entry.edits, ...changes];

    if (entry.flushing) return;
    entry.flushing = true;
    entry.queue = entry.queue
      .then(() => flush(entry))
      .catch(() => undefined)
      .finally(() => {
        entry.flushing = false;
      });
  },

  /** Hands the file's document back to the disk once its buffer holds what the file does. */
  settled(folder: string, path: string): void {
    const entry = held.get(documentKey(folder, path));

    if (entry === undefined) return;
    entry.whole = false;
    entry.edits = [];
    entry.queue = entry.queue
      .then(async () => {
        if (!entry.sent) return;
        entry.sent = false;
        entry.version = undefined;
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
        if (entry.sent) return;
        const shared = await connection.call("documents.read", address);

        entry.version = shared.version;

        if (
          shared.dirty === true &&
          shared.origin?.startsWith(ORIGINS) === true &&
          shared.origin !== ORIGIN
        ) {
          entry.version = (await connection.call("documents.reload", address)).version;
        }
      })
      .catch(() => undefined);
  },

  /** Waits until every change made to the folder's files has arrived. */
  async ready(folder: string): Promise<void> {
    await Promise.all(
      [...held.values()].flatMap((entry) => (entry.folder === folder ? [entry.queue] : [])),
    );
  },
};
