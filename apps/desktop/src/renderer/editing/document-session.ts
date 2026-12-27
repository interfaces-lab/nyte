import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Events, WorkspaceEdit as DocumentEdit } from "@nyte-ai/sdk/server";
import type { Editor, EditorChange } from "@nyte-ai/ui/diffs/edit";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { editorSettings } from "../lib/editor-settings.ts";
import { replaceContents } from "./outside-edits.ts";
import { keepLineBreaks } from "./kept-breaks.ts";
import { firstLineBreak, readLineBreak, withLineBreak } from "./line-breaks.ts";
import type { LineBreak } from "./line-breaks.ts";
import { holdText } from "./kept-text.ts";
import type { KeptText } from "./kept-text.ts";
import { alongWith, rejoinText, serverTexts, takesBase, tellBothStay } from "./rejoin-text.ts";
import type { UnsavedText } from "./rejoin-text.ts";
import { applyRemoteEdits, documentEdits, editedText } from "./remote-edits.ts";

type OpenEvent = Events<"documents.open">;

const SAVE_WAIT_MS = 10_000;

interface DocumentAddress {
  readonly folder: string;
  path: string;
  /** Names the document wherever its file goes. A server of an earlier version doesn't tell it. */
  id?: string;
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
 * text lives in the server's document, so it outlasts the session. With auto save on, it saves once
 * the text went unedited for the delay, unless it is in conflict, refused, already being saved or
 * the file is gone.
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
  let lineBreak: LineBreak = "\n";
  let sameLines = true;
  let version = 0;
  let accepted = latestText;
  let acceptedEdits: DocumentEdit[] = [];
  let pending: DocumentEdit[] = [];
  let sending: Promise<void> | undefined;
  let stale = false;
  let failure: Error | undefined;
  let refused = false;
  let link = input.connection.state.get();
  let server = serverTexts(link);
  let kept: string | undefined;
  let unanswered: readonly DocumentEdit[] = [];
  let refusedAt: string | undefined;
  let shownAt = address.path;
  let left: string | undefined;
  let base = seed;
  let rebase: string | undefined;
  let restores: string | undefined;
  let owed: UnsavedText | undefined;
  let disk: string | undefined;
  let unsaved = false;
  let unsent = false;
  let applying = false;
  let first = true;
  let saves = 0;
  let typedSinceSave = false;
  let autoSaver: (() => Promise<unknown>) | undefined;
  let autoSaveTimer: ReturnType<typeof setTimeout> | undefined;
  let state: DocumentState = { dirty: false, deleted: false, conflict: false, disk: "" };

  const attached = () => {
    const current = input.editor();

    return current?.getFile() === undefined ? undefined : current;
  };

  // WARNING: the editor writes every line break of a text as the first one, and the server keeps each. latestText is then the text, not the editor's.
  const setText = (next: string): void => {
    latestText = next;
    lineBreak = firstLineBreak(next) ?? lineBreak;
    sameLines = lineBreak !== "\r" && readLineBreak(next) !== "mixed";
  };

  const text = (): string => {
    const current = sameLines ? attached() : undefined;

    return current === undefined ? latestText : withLineBreak(current.getText(), lineBreak);
  };

  const write = (change: () => void): void => {
    applying = true;
    change();
    applying = false;
  };

  const notify = (): void => {
    for (const listener of listeners) listener();
  };

  if (seed !== undefined) setText(seed);

  const publish = (next: DocumentState): void => {
    if (
      next.dirty === state.dirty &&
      next.conflict === state.conflict &&
      next.disk === state.disk &&
      next.unreadable === state.unreadable
    ) {
      return;
    }
    const freed = (state.conflict && !next.conflict) || (state.deleted && !next.deleted);

    state = next;
    if (!state.dirty && !unsent) typedSinceSave = false;
    input.onState(state);
    if (freed && typedSinceSave) restartAutoSave();
  };

  const held = (): string =>
    acceptedEdits.length === 0 ? accepted : editedText(accepted, acceptedEdits);

  const unsavedText = (): UnsavedText => ({
    ...(owed ?? { id: address.id, base, disk, held: held(), server, kept }),
    text: text(),
  });

  const merge = (latest: OpenEvent): void => {
    const theirs = latest.text ?? "";
    const sent = unanswered.length === 0 ? undefined : editedText(held(), unanswered);

    if (theirs === sent) owed = undefined;
    const mine = text();
    const from = { ...unsavedText(), ...(theirs === sent && { held: sent }) };
    const clean = latest.dirty !== true;
    const now = input.connection.state.get();
    const live = owed === undefined && link === now;
    const joined = rejoinText(
      from,
      {
        id: latest.id,
        text: theirs,
        disk: latest.disk,
        dirty: latest.dirty,
        restored: latest.restored,
        version: latest.version,
        kept: latest.kept,
      },
      { server: serverTexts(now), takesBase: takesBase(input.connection), live },
    );
    const next = joined.text;

    if (joined.both) tellBothStay(address.path);
    rebase = joined.base;
    restores = joined.restores;
    if (clean) base = rebase ?? theirs;
    else base = latest.base ?? base;
    accepted = theirs;
    acceptedEdits = [];
    unanswered = [];
    if (latest.id !== undefined) address.id = latest.id;
    version = latest.version;
    disk = latest.conflict === true ? undefined : latest.disk;
    link = now;
    server = serverTexts(now);
    kept = latest.kept;
    unsaved = !clean;
    pending = documentEdits(theirs, next);
    unsent = pending.length > 0;
    owed = unsent && (!live || rebase !== undefined) ? from : undefined;
    publish({ ...state, dirty: unsaved || unsent });

    if (next === mine) return;
    setText(next);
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
          const latest = await input.connection.call("documents.read", address);

          if (latest.path !== undefined && !latest.path.startsWith("../")) {
            address.path = latest.path;
          }
          merge(latest);
          continue;
        }
        const changes = pending;

        pending = [];
        unanswered = changes;
        version = (
          await input.connection.call("documents.change", {
            ...address,
            version,
            origin,
            changes,
            ...alongWith(input.connection, { base: rebase, restores }),
          })
        ).version;
        rebase = undefined;
        restores = undefined;
        owed = undefined;
        unanswered = [];
        refusedAt = undefined;
        refused = false;
        acceptedEdits.push(...changes);
        unsent = pending.length > 0;
      } catch (cause) {
        stale = true;
        publish({ ...state, dirty: state.dirty || unsent });
        const moved =
          cause instanceof ServerError &&
          cause.code === "not_found" &&
          unanswered.length > 0 &&
          refusedAt !== address.path;

        if (moved) refusedAt = address.path;
        if (!(cause instanceof ServerError && cause.code === "unknown")) unanswered = [];
        if (!(
          moved ||
          (cause instanceof ServerError && (cause.code === "conflict" || cause.code === "unknown"))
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

  const restartAutoSave = (): void => {
    clearTimeout(autoSaveTimer);
    if (autoSaver === undefined || !editorSettings.autoSave.get()) return;
    autoSaveTimer = setTimeout(() => {
      if (!editorSettings.autoSave.get()) return;
      if (saves > 0) restartAutoSave();
      else if ((state.dirty || unsent) && !state.conflict && !state.deleted && !refused) {
        void autoSaver?.();
      }
    }, editorSettings.autoSaveDelay.get());
  };

  const queue = (changes: readonly DocumentEdit[]): void => {
    pending.push(...changes);
    unsent ||= changes.length > 0;
    if (changes.length > 0) {
      typedSinceSave = true;
      restartAutoSave();
    }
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
    disk = event.disk;
    base = accepted = held();
    acceptedEdits = [];
  };

  const follow = (event: OpenEvent): void => {
    // WARNING: a read can have led to the new path already, where the stream then opens and says no path.
    const path = event.path ?? (event.from === undefined ? address.path : shownAt);

    if (path === shownAt) return;
    shownAt = path;
    if (path.startsWith("../")) {
      left = `${address.path} was moved out of this folder`;

      return;
    }
    left = undefined;
    // WARNING: another document may be at the new path, with versions of its own.
    if (address.path !== path && event.from !== undefined) stale = true;
    address.path = path;
    input.onMoved?.(path);
  };

  const apply = (event: OpenEvent): void => {
    const whole = event.from === undefined;

    if (event.id !== undefined && !unsent) address.id = event.id;
    follow(event);
    publish({
      dirty: event.dirty === true || (whole && !first && state.dirty),
      deleted: event.disk === "absent",
      conflict: event.conflict === true,
      disk: event.disk,
      unreadable: left ?? event.unreadable,
    });

    if (event.dirty === true && event.base !== undefined) input.onBase?.(event.base);

    if (first) {
      first = false;
      link = input.connection.state.get();
      server = serverTexts(link);
      kept = event.kept;
      disk = event.conflict === true ? undefined : event.disk;
      base = event.dirty === true ? event.base : (event.text ?? "");
      version = event.version;
      unsaved = event.dirty === true;
      stale = unsaved && link.kind !== "open";
      if (seed === undefined) {
        accepted = event.text ?? "";
        setText(accepted);
        input.onReady(latestText);
      }
      queue([]);

      return;
    }

    // WARNING: a stream can be back before the connection says which server it is with.
    if (whole && sending === undefined && input.connection.state.get().kind === "open") {
      stale = false;
      merge(event);
      queue([]);
      if (typedSinceSave) restartAutoSave();

      return;
    }

    if (whole) {
      stale = true;
      queue([]);

      return;
    }
    unsaved = event.dirty === true;
    if (event.base !== undefined) base = event.base;

    if (event.origin === origin) {
      noteClean(event);
      version = Math.max(version, event.version);

      return;
    }

    if (event.version <= version && !stale) {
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
    disk = event.conflict === true ? undefined : event.disk;
    if (sameLines && edits.every((edit) => (readLineBreak(edit.text) ?? lineBreak) === lineBreak)) {
      write(() => applyRemoteEdits(current, edits));
    } else {
      setText(editedText(text(), edits));
      write(() => replaceContents(current, latestText));
    }
    acceptedEdits.push(...edits);
    noteClean(event);
    notify();
    input.onReplaced?.();
  };

  const onlyCopy = (): KeptText | undefined =>
    unsent || (state.dirty && link !== input.connection.state.get())
      ? { ...address, ...unsavedText() }
      : undefined;

  return {
    text,
    unsaved: (): boolean => state.dirty || unsent,
    deleted: (): boolean => state.deleted,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    edit: (contents: string): void => {
      const from = latestText;

      setText(contents);
      queue(documentEdits(from, contents));
      notify();
    },
    edited: (changes: readonly EditorChange[]): boolean => {
      if (applying) return false;
      if (!sameLines) {
        const kept = keepLineBreaks(latestText, changes, lineBreak);

        setText(kept.text);
        queue(kept.edits);
        notify();

        return true;
      }
      queue(
        changes
          .toSorted((one, two) => one.start - two.start || one.end - two.end)
          .toReversed()
          .map((change) => ({
            range: change.range,
            text: withLineBreak(change.text, lineBreak),
          })),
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
      saves += 1;
      try {
        await reach();
        await input.connection.call("documents.save", {
          ...address,
          ...(overwrite && { overwrite }),
          ...(editorSettings.formatOnSave.get() &&
            input.connection.supports("documents.save", "format") && { format: true }),
        });
      } finally {
        saves -= 1;
      }
    },
    autoSave: (save: () => Promise<unknown>): (() => void) => {
      autoSaver = save;

      return () => {
        autoSaver = undefined;
        clearTimeout(autoSaveTimer);
      };
    },
    atVersion: async <Answer>(
      work: (document: { readonly id?: string; readonly document: number }) => Promise<Answer>,
    ): Promise<Answer> => {
      await reach();
      try {
        return await work({
          document: version,
          ...(address.id !== undefined && { id: address.id }),
        });
      } catch (cause) {
        if (cause instanceof ServerError && cause.code === "conflict") {
          stale = true;
          queue([]);
        }
        throw cause;
      }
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
