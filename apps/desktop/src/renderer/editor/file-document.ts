import type { EditorChange } from "@nyte-ai/ui/diffs/edit";
import { errorMessage } from "../../shared/error-message.ts";

/** The version `files.read` names a file's content by, which `files.write` takes as `expect`. */
type FileVersion = string;

/** A text file as `files.read` reads it. */
export interface TextFile {
  readonly path: string;
  readonly contents: string;
  readonly version: FileVersion;
}

/** What a save's write answers: the new version, or that the file on disk is not what was read. */
export type WriteOutcome =
  | { readonly kind: "saved"; readonly version: FileVersion }
  | { readonly kind: "stale" }
  | { readonly kind: "missing-parent" };

interface FileSaveInput {
  readonly path: string;
  readonly contents: string;
  readonly version: FileVersion;
}

interface FileSaveOperations {
  readonly write: (input: FileSaveInput) => Promise<WriteOutcome>;
  readonly format?: () => Promise<string | null>;
}

type FileSaveState =
  | { readonly kind: "idle" }
  | { readonly kind: "saving" }
  | { readonly kind: "saved" }
  | { readonly kind: "conflict" }
  | { readonly kind: "error"; readonly message: string };

/** The state of an open file's document. A new snapshot replaces it on every change. */
export interface FileDocumentSnapshot {
  /** The file's text as it was last read from or written to disk. */
  readonly savedContents: string;
  /** The disk version of `savedContents`, which the next save expects to find. */
  readonly version: FileVersion;
  /** Whether the text differs from `savedContents`. */
  readonly dirty: boolean;
  /** Counts the changes to the text. */
  readonly revision: number;
  /** The edits that made this revision's text from the one before, when an editor or an edit named them. */
  readonly changes?: readonly EditorChange[];
  /** How the latest save went: idle, saving, saved, a conflict with a newer file on disk, or an error. */
  readonly status: FileSaveState;
  /** Why formatting on save failed, or null when it didn't. */
  readonly formatFailure: string | null;
}

/**
 * An editor that shows the document. While one is attached it owns the text: the document reads it from there only
 * when something needs the whole text (a save, a format, the draft other panels read), and writes into it as edits.
 */
export interface DocumentEditor {
  readonly text: () => string;
  readonly length: () => number;
  readonly replace: (contents: string) => void;
  readonly apply: (changes: readonly EditorChange[]) => void;
  readonly alive: () => boolean;
}

/**
 * One open file's document, starting from the file as read from disk. Without an editor attached it holds the text
 * itself, so a hidden tab, a save or a discard work the same. With editors attached, they hold it: Pierre's
 * `TextDocument` owns the draft and its history, and the document follows their changes without copying the text per
 * keystroke. `edit` is one undo step. Given the changes that make its text, the editors apply exactly those, so
 * carets keep their place.
 */
export function createFileDocument(document: TextFile) {
  let path = document.path;
  let held = document.contents;
  let heldLength = flatLength(held);
  let savedLength = flatLength(document.contents);
  const editors: DocumentEditor[] = [];
  let writing: { readonly editor: DocumentEditor; readonly reported: boolean } | undefined;
  let saving: Promise<void> | undefined;
  let again: { operations: FileSaveOperations; readonly done: Promise<void> } | undefined;
  let arrived: TextFile | undefined;

  const reader = (): DocumentEditor | undefined => editors.find((editor) => editor.alive());

  const text = (): string => reader()?.text() ?? held;

  const length = (): number => reader()?.length() ?? heldLength;

  let snapshot: FileDocumentSnapshot = {
    savedContents: document.contents,
    version: document.version,
    dirty: false,
    revision: 0,
    status: { kind: "idle" },
    formatFailure: null,
  };

  const listeners = new Set<() => void>();
  const publish = (next: FileDocumentSnapshot): void => {
    snapshot = next;

    for (const listener of listeners) listener();
  };

  const differs = (saved: string, savedFlat: number): boolean =>
    length() !== savedFlat || text() !== saved;

  const typed = (changes: readonly EditorChange[] | undefined): void =>
    publish({
      ...snapshot,
      dirty: differs(snapshot.savedContents, savedLength),
      revision: snapshot.revision + 1,
      changes,
      status:
        snapshot.status.kind === "saved" || snapshot.status.kind === "error"
          ? { kind: "idle" }
          : snapshot.status,
      formatFailure: null,
    });

  const write = (editor: DocumentEditor, reported: boolean, change: () => void): void => {
    writing = { editor, reported };

    try {
      change();
    } finally {
      writing = undefined;
    }
  };

  const setText = (contents: string, changes?: readonly EditorChange[]): boolean => {
    if (contents === text()) return false;
    held = contents;
    heldLength = flatLength(contents);

    const first = reader();

    for (const editor of editors.filter((each) => each.alive())) {
      write(editor, changes === undefined && editor === first, () =>
        changes === undefined ? editor.replace(contents) : editor.apply(changes),
      );
    }

    return true;
  };

  const reload = (next: TextFile): void => {
    setText(next.contents);
    savedLength = flatLength(next.contents);
    publish({
      savedContents: next.contents,
      version: next.version,
      dirty: false,
      revision: snapshot.revision + 1,
      status: { kind: "idle" },
      formatFailure: null,
    });
  };

  const format = async (run: () => Promise<string | null>): Promise<void> => {
    const failure = await run().catch((cause: unknown) => errorMessage(cause));
    publish({ ...snapshot, formatFailure: failure });
  };

  const observeDisk = (next: TextFile): void => {
    if (saving !== undefined) {
      arrived = next;

      return;
    }

    if (snapshot.status.kind === "saving" || snapshot.dirty) return;

    if (snapshot.version === next.version) return;
    reload(next);
  };

  const saveOnce = async (operations: FileSaveOperations): Promise<void> => {
    const captured = snapshot;
    publish({ ...snapshot, status: { kind: "saving" } });

    try {
      if (operations.format !== undefined) await format(operations.format);
      const contents = text();
      const outcome = await operations.write({
        path,
        contents,
        version: captured.version,
      });

      if (outcome.kind === "stale") {
        publish({ ...snapshot, status: { kind: "conflict" } });

        return;
      }

      if (outcome.kind === "missing-parent") {
        publish({
          ...snapshot,
          status: { kind: "error", message: "The file's folder is gone." },
        });

        return;
      }

      savedLength = flatLength(contents);
      publish({
        ...snapshot,
        savedContents: contents,
        version: outcome.version,
        dirty: differs(contents, savedLength),
        status: { kind: "saved" },
      });
    } catch (cause: unknown) {
      publish({
        ...snapshot,
        status: {
          kind: "error",
          message: errorMessage(cause),
        },
      });
    } finally {
      saving = undefined;
      const late = arrived;
      arrived = undefined;

      if (late !== undefined && late.version !== captured.version) observeDisk(late);
    }
  };

  const save = (operations: FileSaveOperations): Promise<void> => {
    if (saving === undefined) {
      saving = saveOnce(operations);

      return saving;
    }

    if (again !== undefined) {
      again.operations = operations;

      return again.done;
    }

    const done = saving.then(async () => {
      const next = again;
      again = undefined;

      if (next !== undefined && snapshot.dirty) await save(next.operations);
    });

    again = { operations, done };

    return done;
  };

  return {
    getSnapshot: (): FileDocumentSnapshot => snapshot,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    text,
    move(nextPath: string): void {
      path = nextPath;
    },
    edit(contents: string, changes?: readonly EditorChange[]): void {
      if (!setText(contents, changes)) return;
      typed(changes);
    },
    attach(editor: DocumentEditor): void {
      const current = text();

      editors.push(editor);

      if (editor.text() !== current) {
        write(editor, editors.length === 1, () => editor.replace(current));
      }
    },
    detach(editor: DocumentEditor, final: string): void {
      const index = editors.indexOf(editor);

      if (index === -1) return;
      editors.splice(index, 1);

      if (editors.length > 0) return;
      held = final;
      heldLength = flatLength(final);
    },
    edited(editor: DocumentEditor, changes: readonly EditorChange[]): boolean {
      if (writing !== undefined) return writing.editor === editor && writing.reported;

      for (const other of editors) {
        if (other !== editor && other.alive()) write(other, false, () => other.apply(changes));
      }

      typed(changes);

      return true;
    },
    observeDisk,
    format,
    discard(next: TextFile): void {
      if (snapshot.status.kind === "saving") return;
      reload(next);
    },
    save,
  };
}

export type FileBuffer = ReturnType<typeof createFileDocument>;

export function flatLength(text: string): number {
  return text.includes("\r") ? text.replaceAll(/\r\n|\r/gu, "\n").length : text.length;
}

/** What an editor shows of its buffer besides the text: whether it differs from disk, and how saving is going. */
export type BufferState = Omit<FileDocumentSnapshot, "revision" | "changes">;

export function bufferState(snapshot: FileDocumentSnapshot): BufferState {
  return {
    dirty: snapshot.dirty,
    savedContents: snapshot.savedContents,
    version: snapshot.version,
    status: snapshot.status,
    formatFailure: snapshot.formatFailure,
  };
}

export function sameBufferState(first: BufferState, second: BufferState): boolean {
  return (
    first.dirty === second.dirty &&
    first.savedContents === second.savedContents &&
    first.version === second.version &&
    first.status === second.status &&
    first.formatFailure === second.formatFailure
  );
}
