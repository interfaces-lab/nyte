import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Events, WorkspaceEdit as DocumentEdit } from "@nyte-ai/sdk/server";
import type { Editor, EditorChange } from "@nyte-ai/ui/diffs/edit";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { replaceContents } from "./outside-edits.ts";
import { holdText } from "./kept-text.ts";
import type { KeptText } from "./kept-text.ts";
import { rejoinText } from "./rejoin-text.ts";
import { applyRemoteEdits, documentEdits, editedText, mergeText } from "./remote-edits.ts";

type OpenEvent = Events<"documents.open">;

const SAVE_WAIT_MS = 10_000;

interface DocumentAddress {
  readonly folder: string;
  path: string;
}

/** A document's stream from the server, started before anything shows it. */
export interface DocumentOpening {
  /** Where the stream opens the document. It opens it there again when the connection returns. */
  readonly address: DocumentAddress;
  readonly events: AsyncIterable<OpenEvent>;
  /** The document's text once it arrived. */
  readonly text: () => string | undefined;
  /** Settles when the text arrived or never will. */
  readonly arrived: Promise<void>;
  readonly stop: AbortController;
}

export function openDocument(connection: Connection, address: DocumentAddress): DocumentOpening {
  const stop = new AbortController();
  const source = connection.watch("documents.open", address, { signal: stop.signal });
  const stream = source[Symbol.asyncIterator]();
  const first = stream.next();
  let text: string | undefined;

  return {
    address,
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
  /** Why the file can't be read as text now. The text stays as it was. */
  readonly unreadable?: string | undefined;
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
  /** The text is unsaved, and was made from this text of the file. */
  readonly onBase?: (text: string) => void;
  /** The file moved, and the document with it. */
  readonly onMoved?: (path: string) => void;
  /** The server refuses the text as it is now, so it can't be saved. */
  readonly onRefused?: (cause: Error) => void;
}) {
  const address: DocumentAddress = input.opening?.address ?? {
    folder: input.folder,
    path: input.path,
  };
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
  let refused = false;
  let link = input.connection.state.get();
  let base = seed;
  let rebase: string | undefined;
  let unsaved = false;
  let unsent = false;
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
      next.disk === state.disk &&
      next.unreadable === state.unreadable
    ) {
      return;
    }
    state = next;
    input.onState(state);
  };

  const held = (): string =>
    acceptedEdits.length === 0 ? accepted : editedText(accepted, acceptedEdits);

  const merge = (latest: Pick<OpenEvent, "text" | "version" | "dirty" | "base">): void => {
    const theirs = latest.text ?? "";
    const mine = text();
    const before = held();
    const clean = latest.dirty !== true;
    let next: string;

    if (latest.version > version || theirs === before) next = mergeText(before, mine, theirs);
    else if (base === undefined && (unsaved || mine !== before)) next = mine;
    else ({ text: next, base: rebase } = rejoinText({ base: base ?? before, text: mine }, latest));

    if (clean) base = rebase ?? theirs;
    else base = latest.base ?? base;
    accepted = theirs;
    acceptedEdits = [];
    version = latest.version;
    link = input.connection.state.get();
    unsaved = !clean;
    pending = documentEdits(theirs, next);
    unsent = pending.length > 0;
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
      // WARNING: another server may answer after a drop, whose versions count anew.
      if (link !== input.connection.state.get()) stale = true;
      try {
        if (stale) {
          stale = false;
          merge(await input.connection.call("documents.read", address));
          continue;
        }
        const changes = pending;

        pending = [];
        version = (
          await input.connection.call("documents.change", {
            ...address,
            version,
            origin,
            changes,
            ...(rebase !== undefined && input.connection.supports("documents.change", "base")
              ? { base: rebase }
              : {}),
          })
        ).version;
        rebase = undefined;
        refused = false;
        acceptedEdits.push(...changes);
        unsent = pending.length > 0;
      } catch (cause) {
        stale = true;
        publish({ ...state, dirty: true });

        if (!(
          cause instanceof ServerError &&
          (cause.code === "conflict" || cause.code === "unknown")
        )) {
          failure = new Error(errorMessage(cause));
          if (cause instanceof ServerError && cause.code === "bad_request" && !refused) {
            refused = true;
            input.onRefused?.(failure);
          }
          break;
        }
      }
    }
    sending = undefined;
  };

  const queue = (changes: readonly DocumentEdit[]): void => {
    pending.push(...changes);
    unsent ||= changes.length > 0;
    if (sending === undefined && (pending.length > 0 || stale)) sending = send();
  };

  const settle = async (): Promise<void> => {
    if (link !== input.connection.state.get()) stale = true;
    queue([]);
    await sending;
    if (failure !== undefined) throw failure;
  };

  const reach = async (): Promise<void> => {
    const late = Promise.withResolvers<never>();
    const timer = setTimeout(
      () =>
        late.reject(new Error("Couldn't reach the Nyte server. Try again once it's connected.")),
      SAVE_WAIT_MS,
    );

    try {
      await Promise.race([settle(), late.promise]);
    } finally {
      clearTimeout(timer);
    }
  };

  const noteClean = (event: OpenEvent): void => {
    if (event.dirty === true || event.version !== version) return;
    base = accepted = held();
    acceptedEdits = [];
  };

  const apply = (event: OpenEvent): void => {
    publish({
      dirty: event.dirty === true,
      deleted: event.disk === "absent",
      conflict: event.conflict === true,
      disk: event.disk,
      unreadable: event.unreadable,
    });

    if (event.dirty === true && event.base !== undefined) input.onBase?.(event.base);

    if (event.path !== undefined && event.path !== address.path && !event.path.startsWith("../")) {
      address.path = event.path;
      input.onMoved?.(event.path);
    }

    if (first) {
      first = false;
      link = input.connection.state.get();
      base = event.dirty === true ? event.base : (event.text ?? "");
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
    if (event.base !== undefined) base = event.base;

    if (event.origin === origin) {
      noteClean(event);
      version = Math.max(version, event.version);

      return;
    }

    if (event.from !== undefined && event.version <= version && !stale) {
      noteClean(event);

      return;
    }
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
    noteClean(event);
    notify();
    input.onReplaced?.();
  };

  const onlyCopy = (): KeptText | undefined =>
    unsent || (state.dirty && input.connection.state.get().kind !== "open")
      ? { ...address, base, text: text() }
      : undefined;

  return {
    text,
    unsaved: (): boolean => state.dirty || unsent,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    edit: (contents: string): void => {
      const from = latestText;

      latestText = contents;
      queue(documentEdits(from, contents));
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
      await reach();
      await input.connection.call(
        "documents.save",
        overwrite ? { ...address, overwrite } : address,
      );
    },
    discard: async (): Promise<void> => {
      await reach();
      await input.connection.call("documents.reload", address);
    },
    mergeFile: async (): Promise<void> => {
      await reach();
      await input.connection.call("documents.reload", { ...address, merge: true });
    },
    start: (): (() => void) => {
      const release = holdText(onlyCopy);
      const { events, stop } = input.opening ?? openDocument(input.connection, address);

      void (async () => {
        for await (const event of events) {
          apply(event);

          if (event.dirty !== true && sending === undefined && !stale) input.onClean?.(text());
        }
      })().catch((cause: unknown) => {
        if (stop.signal.aborted) return;
        if (first) input.onError(cause);
        else publish({ ...state, unreadable: errorMessage(cause) });
      });

      return () => {
        stop.abort();
        void (sending ?? Promise.resolve()).then(release);
      };
    },
  };
}
