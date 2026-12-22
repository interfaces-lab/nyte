import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Events, WorkspaceEdit as DocumentEdit } from "@nyte-ai/sdk/server";
import type { Editor, EditorChange } from "@nyte-ai/ui/diffs/edit";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { lineEdits, replaceContents } from "./outside-edits.ts";
import { applyRemoteEdits, editedText, mergeText } from "./remote-edits.ts";

type OpenEvent = Events<"documents.open">;

/** A document's stream from the server, started before anything shows it. */
export interface DocumentOpening {
  readonly events: AsyncIterable<OpenEvent>;
  /** The document's text once it arrived. */
  readonly text: () => string | undefined;
  /** Settles when the text arrived or never will. */
  readonly arrived: Promise<void>;
  readonly stop: AbortController;
}

export function openDocument(
  connection: Connection,
  address: { readonly folder: string; readonly path: string },
): DocumentOpening {
  const stop = new AbortController();
  const source = connection.watch("documents.open", address, { signal: stop.signal });
  const stream = source[Symbol.asyncIterator]();
  const first = stream.next();
  let text: string | undefined;

  return {
    events: {
      async *[Symbol.asyncIterator]() {
        for (let next = await first; next.done !== true; next = await stream.next()) {
          yield next.value;
        }
      },
    },
    text: () => text,
    arrived: first.then(
      (event) => {
        if (event.done !== true) text = event.value.text ?? "";
      },
      () => undefined,
    ),
    stop,
  };
}

export interface DocumentState {
  readonly dirty: boolean;
  readonly deleted: boolean;
  readonly conflict: boolean;
  /** Names what the file holds on disk. */
  readonly disk: string;
}

type SessionInput = Parameters<typeof createDocumentSession>[0];

export type DocumentSession = ReturnType<typeof createDocumentSession>;

export function useDocumentSession(input: SessionInput): DocumentSession {
  const [session] = useState(() => createDocumentSession(input));

  useMountEffect(() => session.start());

  return session;
}

/**
 * One window's side of a document the server holds. It sends the editor's edits, applies everyone
 * else's to it, and merges the two when they were made at once or while the server was away. Unsaved
 * text lives in the server's document, so it outlasts the session.
 */
export function createDocumentSession(input: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly editor: () => Pick<Editor, "getFile" | "getText" | "applyEdits"> | undefined;
  readonly opening?: DocumentOpening;
  readonly onReady: (text: string) => void;
  readonly onError: (cause: unknown) => void;
  readonly onState: (state: DocumentState) => void;
  /** The text changed other than by this window's edits. */
  readonly onReplaced?: () => void;
  /** The text is what the file holds. */
  readonly onClean?: (text: string) => void;
}) {
  const address = { folder: input.folder, path: input.path };
  const origin = crypto.randomUUID();
  const listeners = new Set<() => void>();
  const seed = input.opening?.text();
  let latestText = seed ?? "";
  let version = 0;
  let accepted = latestText;
  let acceptedEdits: DocumentEdit[] = [];
  let pending: DocumentEdit[] = [];
  let sending: Promise<void> | undefined;
  let stale = false;
  let failure: Error | undefined;
  let unsaved = false;
  let applying = false;
  let first = true;
  let state: DocumentState = { dirty: false, deleted: false, conflict: false, disk: "" };

  const attached = () => {
    const current = input.editor();

    return current?.getFile() === undefined ? undefined : current;
  };

  const text = (): string => attached()?.getText() ?? latestText;

  const write = (change: () => void): void => {
    applying = true;
    change();
    applying = false;
  };

  const notify = (): void => {
    for (const listener of listeners) listener();
  };

  const publish = (next: DocumentState): void => {
    if (
      next.dirty === state.dirty &&
      next.conflict === state.conflict &&
      next.disk === state.disk
    ) {
      return;
    }
    state = next;
    input.onState(state);
  };

  const editsTo = (from: string, contents: string): DocumentEdit[] =>
    lineEdits(from, contents)
      .toReversed()
      .map((edit) => ({ range: edit.range, text: edit.newText }));

  const merge = (latest: Pick<OpenEvent, "text" | "version" | "dirty">): void => {
    const theirs = latest.text ?? "";
    const mine = text();
    const restarted = unsaved && latest.version <= version;
    const next = mergeText(restarted ? theirs : editedText(accepted, acceptedEdits), mine, theirs);

    accepted = theirs;
    acceptedEdits = [];
    version = latest.version;
    unsaved = latest.dirty === true;
    pending = editsTo(theirs, next);
    publish({ ...state, dirty: unsaved || pending.length > 0 });

    if (next === mine) return;
    latestText = next;
    const current = attached();

    if (current !== undefined) write(() => replaceContents(current, next));
    notify();
    input.onReplaced?.();
  };

  const send = async (): Promise<void> => {
    failure = undefined;

    while (pending.length > 0 || stale) {
      try {
        if (stale) {
          stale = false;
          merge(await input.connection.call("documents.read", address));
          continue;
        }
        const changes = pending;

        pending = [];
        version = (
          await input.connection.call("documents.change", { ...address, version, origin, changes })
        ).version;
        acceptedEdits.push(...changes);
      } catch (cause) {
        stale = true;
        publish({ ...state, dirty: true });

        if (!(
          cause instanceof ServerError &&
          (cause.code === "conflict" || cause.code === "unknown")
        )) {
          failure = new Error(errorMessage(cause));
          break;
        }
      }
    }
    sending = undefined;
  };

  const queue = (changes: readonly DocumentEdit[]): void => {
    pending.push(...changes);
    if (sending === undefined && (pending.length > 0 || stale)) sending = send();
  };

  const settle = async (): Promise<void> => {
    queue([]);
    await sending;
    if (failure !== undefined) throw failure;
  };

  const apply = (event: OpenEvent): void => {
    publish({
      dirty: event.dirty === true,
      deleted: event.disk === "absent",
      conflict: event.conflict === true,
      disk: event.disk,
    });

    if (first) {
      first = false;
      version = event.version;
      unsaved = event.dirty === true;
      if (seed !== undefined) return;
      latestText = accepted = event.text ?? "";
      input.onReady(latestText);

      return;
    }

    if (event.from === undefined && sending === undefined) {
      stale = false;
      merge(event);
      queue([]);

      return;
    }

    if (event.from !== undefined) unsaved = event.dirty === true;

    if (event.origin === origin) {
      version = Math.max(version, event.version);

      return;
    }

    if (event.from !== undefined && event.version <= version && !stale) return;
    const current = attached();

    if (sending !== undefined || stale || event.from !== version || current === undefined) {
      stale = true;
      queue([]);

      return;
    }
    const edits = event.edits ?? [];

    version = event.version;
    write(() => applyRemoteEdits(current, edits));
    acceptedEdits.push(...edits);
    notify();
    input.onReplaced?.();
  };

  return {
    text,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    edit: (contents: string): void => {
      const from = latestText;

      latestText = contents;
      queue(editsTo(from, contents));
      notify();
    },
    edited: (changes: readonly EditorChange[]): boolean => {
      if (applying) return false;
      queue(
        changes
          .toSorted((one, two) => two.start - one.start)
          .map((change) => ({ range: change.range, text: change.text })),
      );
      notify();

      return true;
    },
    attached: (): void => {
      const current = attached();

      if (current !== undefined) write(() => replaceContents(current, latestText));
    },
    keep: (): void => {
      latestText = text();
    },
    flush: (): Promise<void> => sending ?? Promise.resolve(),
    save: async (overwrite: boolean): Promise<void> => {
      await settle();
      await input.connection.call(
        "documents.save",
        overwrite ? { ...address, overwrite } : address,
      );
    },
    discard: async (): Promise<void> => {
      await settle();
      await input.connection.call("documents.reload", address);
    },
    start: (): (() => void) => {
      const { events, stop } = input.opening ?? openDocument(input.connection, address);

      void (async () => {
        for await (const event of events) {
          apply(event);

          if (event.dirty !== true && sending === undefined && !stale) input.onClean?.(text());
        }
      })().catch((cause: unknown) => {
        if (!stop.signal.aborted && first) input.onError(cause);
      });

      return () => stop.abort();
    },
  };
}
