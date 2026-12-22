import type { Connection } from "@nyte-ai/sdk/connect";
import type { Events } from "@nyte-ai/sdk/server";
import type { Editor, EditorChange, Marker } from "@nyte-ai/ui/diffs/edit";
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";
import { lineEdits, replaceContents } from "../editor/outside-edits.ts";
import { errorMessage } from "../../shared/error-message.ts";
import type { IntellisenseController } from "./intellisense.ts";
import { parseLspDiagnostics } from "./lsp.ts";
import type { DiagnosticItem } from "./lsp.ts";
import { applyRemoteEdits } from "./remote-edits.ts";
import type { DocumentReview } from "./review-session.ts";

export interface DocumentDiagnostics {
  readonly errors: number;
  readonly warnings: number;
  readonly items: readonly DiagnosticItem[];
}

export interface DocumentState {
  readonly dirty: boolean;
  readonly deleted: boolean;
  readonly conflict: boolean;
  readonly diagnostics: DocumentDiagnostics;
}

/** An open file tab. Its language feature methods act on the symbol under the caret. */
export interface DocumentHandle {
  /** Sends the user's edits to the server, in order, after the ones still on their way. */
  edited(changes: readonly EditorChange[]): void;
  flush(): Promise<void>;
  /** Saves the file to disk after the pending edits. `overwrite` writes over a copy on disk that changed since. */
  save(overwrite: boolean): Promise<void>;
  editor(): Editor<"file"> | undefined;
  lineCount(): number;
  format(): Promise<void>;
  rename(): void;
  goToDefinition(): void;
  goToTypeDefinition(): void;
  goToImplementation(): void;
  findReferences(): void;
  callHierarchy(): void;
  parameterHints(): void;
  codeActions(): void;
  triggerCompletion(): void;
  focus(): void;
  /** Puts the caret on a 1-based `line` and `column`, scrolls it to the middle and focuses the editor. */
  scrollToLine(line: number, column?: number): void;
  review(): DocumentReview | undefined;
}

/** How a Markdown file shows: as an editable document, or as its source in the editor. */
export type MarkdownView = "document" | "source";

/** The file's text for a view without an editor of its own, such as a Markdown document. */
export interface DocumentBuffer {
  /** The editor's text while one is mounted, else the text the session last knew. */
  readonly text: () => string;
  /** Calls `listener` when the text changes outside the editor. */
  readonly subscribe: (listener: () => void) => () => void;
  /** Replaces the text while no editor is mounted, sent to the server as one edit per changed run of lines. */
  readonly edit: (contents: string) => void;
  /** Holds the editor's text before the editor unmounts, so the next view starts from it. */
  readonly keep: () => void;
}

/** The open file's session with the server: its text, edits and diagnostics, with or without an editor mounted. */
export function createDocument(
  input: {
    readonly connection: Connection;
    readonly folder: string;
    readonly path: string;
    readonly editor: () => Editor<"file"> | undefined;
    readonly viewer: () => CodeViewHandle<undefined, undefined> | null;
    readonly actions: () => IntellisenseController["actions"];
    readonly onFocusRequest: () => void;
    readonly onReady: (text: string, opened: DocumentHandle) => void;
    readonly onError: (message: string) => void;
    readonly onState: (state: DocumentState) => void;
    readonly onMarkers: (markers: Marker[]) => void;
    readonly onSymbolsStale: () => void;
    readonly onClean?: (text: string) => void;
    readonly review?: () => DocumentReview | undefined;
    /** Shows `line` when no editor is mounted to show it, as the source of a Markdown document; false when it can't. */
    readonly reveal?: (line: number) => boolean;
  },
  seed?: string,
): {
  readonly opened: DocumentHandle;
  readonly buffer: DocumentBuffer;
  readonly start: (seed: string | undefined) => () => void;
} {
  const origin = crypto.randomUUID();
  const listeners = new Set<() => void>();
  let stop = new AbortController();
  let seeded = false;
  let version = 0;
  let applying = false;
  let pending: { readonly range: EditorChange["range"]; readonly text: string }[] = [];
  let sending: Promise<void> | undefined;
  let stale = false;
  let first = true;
  let latestText = seed ?? "";
  let markers: Marker[] = [];
  let state: DocumentState = {
    dirty: false,
    deleted: false,
    conflict: false,
    diagnostics: { errors: 0, warnings: 0, items: [] },
  };

  const publish = (next: Partial<DocumentState>): void => {
    const merged = { ...state, ...next };

    if (
      merged.dirty === state.dirty &&
      merged.deleted === state.deleted &&
      merged.conflict === state.conflict &&
      merged.diagnostics === state.diagnostics
    ) {
      return;
    }
    state = merged;
    input.onState(state);
  };

  const take = (text: string): void => {
    latestText = text;
    pending = [];
    const current = input.editor();

    if (current !== undefined) {
      applying = true;
      replaceContents(current, text);
      applying = false;
    }

    for (const listener of listeners) listener();
  };

  const resync = async (): Promise<void> => {
    if (stop.signal.aborted) return;
    const latest = await input.connection.call(
      "documents.read",
      {
        folder: input.folder,
        path: input.path,
      },
      { signal: stop.signal },
    );

    if (stop.signal.aborted) return;
    version = latest.version;
    take(latest.text ?? "");
    input.onSymbolsStale();
  };

  const send = async (): Promise<void> => {
    try {
      while ((pending.length > 0 || stale) && !stop.signal.aborted) {
        if (stale) {
          stale = false;
          await resync().catch(() => undefined);
          continue;
        }

        const changes = pending;

        pending = [];

        try {
          const revised = await input.connection.call(
            "documents.change",
            { folder: input.folder, path: input.path, version, origin, changes },
            { signal: stop.signal },
          );

          version = revised.version;
        } catch {
          stale = true;
        }
      }
    } finally {
      sending = undefined;
    }
  };

  const opened: DocumentHandle = {
    edited(changes) {
      if (applying || stop.signal.aborted) return;
      pending.push(
        ...changes
          .toSorted((firstChange, secondChange) => secondChange.start - firstChange.start)
          .map((change) => ({ range: change.range, text: change.text })),
      );
      sending ??= send();
    },
    flush: () => sending ?? Promise.resolve(),
    async save(overwrite) {
      await sending;
      if (stop.signal.aborted) return;
      await input.connection.call(
        "documents.save",
        {
          folder: input.folder,
          path: input.path,
          ...(overwrite ? { overwrite } : {}),
        },
        { signal: stop.signal },
      );
      if (stop.signal.aborted) return;
      input.onSymbolsStale();
    },
    editor: () => input.editor(),
    lineCount() {
      const current = input.editor();
      const doc = current?.getEditState()?.document;

      if (doc !== undefined) return doc.lineCount;

      const text = current?.getText() ?? latestText;

      return text === "" ? 0 : text.split("\n").length;
    },
    format: () => input.actions().formatDocument(),
    rename: () => input.actions().startRename(),
    goToDefinition: () => input.actions().goToDefinition(),
    goToTypeDefinition: () => input.actions().goToTypeDefinition(),
    goToImplementation: () => input.actions().goToImplementation(),
    findReferences: () => input.actions().findReferences(),
    callHierarchy: () => input.actions().showCallHierarchy(),
    parameterHints: () => input.actions().triggerParameterHints(),
    codeActions: () => input.actions().openCodeActions(),
    triggerCompletion: () => input.actions().triggerCompletion(),
    focus() {
      input.onFocusRequest();
    },
    scrollToLine(line, column) {
      const targetLine = Math.max(1, line);
      const current = input.editor();
      const attached = current?.getFile() !== undefined ? current : undefined;

      if (attached === undefined && input.reveal?.(targetLine) === true) return;

      if (attached !== undefined) {
        const doc = attached.getEditState()?.document;
        const maxLine = doc === undefined ? targetLine - 1 : Math.max(0, doc.lineCount - 1);
        const zeroLine = Math.min(maxLine, targetLine - 1);
        const lineLength = doc?.getLineLength(zeroLine) ?? 0;
        const zeroColumn = column === undefined ? 0 : Math.max(0, Math.min(lineLength, column - 1));

        attached.setViewState({
          selections: [
            {
              start: { line: zeroLine, character: zeroColumn },
              end: { line: zeroLine, character: zeroColumn },
              direction: 0,
            },
          ],
        });
      }

      input.viewer()?.scrollTo({
        type: "line",
        id: input.path,
        lineNumber: targetLine,
        align: "center",
      });

      if (attached !== undefined) attached.focus({ preventScroll: true });
      else input.onFocusRequest();
    },
    review: () => input.review?.(),
  };

  const text = (): string => {
    const current = input.editor();

    return current?.getFile() === undefined ? latestText : current.getText();
  };

  const buffer: DocumentBuffer = {
    text,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    edit: (contents) => {
      const edits = lineEdits(latestText, contents);

      latestText = contents;
      pending.push(
        ...edits.toReversed().map((edit) => ({ range: edit.range, text: edit.newText })),
      );
      sending ??= send();
    },
    keep: () => {
      latestText = text();
    },
  };

  const settle = (event: Events<"documents.open">): void => {
    if (event.dirty === true || sending !== undefined || stale || stop.signal.aborted) return;
    input.onClean?.(text());
  };

  const apply = (event: Events<"documents.open">): void => {
    publish({
      dirty: event.dirty === true,
      deleted: event.disk === "absent",
      conflict: event.conflict === true,
    });

    if (first) {
      first = false;
      version = event.version;

      if (!seeded) {
        latestText = event.text ?? "";
        input.onReady(latestText, opened);
      } else if ((event.text ?? "") !== latestText) {
        take(event.text ?? "");
        input.onSymbolsStale();
      }

      return;
    }

    if (event.origin === origin || event.version <= version) {
      version = Math.max(version, event.version);

      return;
    }

    const current = input.editor();

    if (sending !== undefined) {
      stale = true;

      return;
    }

    if (event.from === undefined) {
      version = event.version;
      take(event.text ?? "");
    } else if (event.from !== version || current === undefined) {
      void resync().catch(() => undefined);

      return;
    } else {
      version = event.version;
      applying = true;
      applyRemoteEdits(current, event.edits ?? []);
      applying = false;
    }

    input.onSymbolsStale();
  };

  const follow = (event: Events<"documents.open">): void => {
    apply(event);
    settle(event);
  };

  return {
    opened,
    buffer,
    start(seed) {
      const session = new AbortController();
      const { signal } = session;

      stop = session;
      first = true;
      seeded = seed !== undefined;
      void (async () => {
        for await (const event of input.connection.watch(
          "documents.open",
          { folder: input.folder, path: input.path },
          { signal },
        )) {
          follow(event);
        }
      })().catch((cause: unknown) => {
        if (signal.aborted) return;
        if (first) input.onError(errorMessage(cause));
      });

      void (async () => {
        for await (const event of input.connection.watch(
          "language.diagnostics",
          { folder: input.folder, path: input.path },
          { signal },
        )) {
          const parsed = parseLspDiagnostics(event.diagnostics, input.path);
          markers = parsed.markers;
          input.onMarkers(markers);
          publish({
            diagnostics: {
              errors: parsed.summary.errors,
              warnings: parsed.summary.warnings,
              items: parsed.items,
            },
          });
          input.editor()?.setMarkers(markers);
        }
      })().catch(() => undefined);

      return () => session.abort();
    },
  };
}
