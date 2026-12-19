import type { Connection } from "@nyte-ai/sdk/connect";
import type { Events } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import type { PostRenderPhase } from "@nyte-ai/ui/diffs";
import { Editor } from "@nyte-ai/ui/diffs/edit";
import type { EditorChange, EditorOptions, EditorType, Marker } from "@nyte-ai/ui/diffs/edit";
import { CodeView } from "@nyte-ai/ui/diffs/react";
import type {
  CodeViewAnnotationArgs,
  CodeViewHandle,
  CodeViewItem,
  CodeViewReactOptions,
} from "@nyte-ai/ui/diffs/react";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { use, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { applyDiffScopes } from "../shared/diff-view.tsx";
import { diffStyles } from "../shared/diff.stylex.ts";
import { createEditorCommands } from "../editor/editor-commands.ts";
import { EDITOR_KEYMAP } from "../editor/editor-keymap.ts";
import {
  editorViewOptions,
  editorWidgetSheet,
  paintEditorTheme,
} from "../editor/editor-view-options.ts";
import type { ThemedFile } from "../editor/editor-view-options.ts";
import { indentUnit } from "../editor/indentation.ts";
import { lineText } from "../editor/line-text.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { replaceContents } from "../editor/outside-edits.ts";
import { useDisplayMode } from "./appearance.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { useIntellisense } from "./intellisense.ts";
import type { IntellisenseController } from "./intellisense.ts";
import { parseLspDiagnostics } from "./lsp.ts";
import type { DefinitionTarget, DiagnosticItem } from "./lsp.ts";
import { editorSemanticColors, SemanticColoring } from "./semantic-paint.ts";
import type { SemanticSource } from "./semantic-paint.ts";
import type { DocumentSymbol } from "./symbols.ts";
import { useEditorHighlighterOptions } from "./syntax-themes.ts";
import { IntellisensePopups } from "./popups.tsx";
import { applyRemoteEdits } from "./remote-edits.ts";
import { ReviewFeedContext } from "./review-feed.ts";
import type { DocumentReview, ReviewSession } from "./review-session.ts";
import {
  FileReviewBar,
  fromReviewUi,
  ReviewAnnotation,
  reviewPointerHandlers,
  useReviewSession,
} from "./review-view.tsx";
import { useDeviceSetting } from "./settings/device.ts";
import type { DeviceSettings } from "./settings/device.ts";
import type { CursorLocation } from "./status-bar.tsx";
import {
  adoptSheet,
  cursorFromSelections,
  focusEditorWithoutScroll,
  markerPopoverSuppressionSheet,
} from "./document-dom.ts";
import { readPrimed } from "./document-prime.ts";

export { dropPrimed, primeDocument } from "./document-prime.ts";

const SYMBOL_RELOAD_DEBOUNCE_MS = 500;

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

type DocumentLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly text: string }
  | { readonly kind: "error"; readonly message: string };

export function createEditor<EType extends EditorType>(
  editorType: EType,
  options: EditorOptions<EType, undefined, undefined>,
  editStateKey?: string,
): Editor<EType> {
  return new Editor(editorType, options, editStateKey);
}

function latestValue<Value>(initial: Value) {
  let value = initial;

  return {
    get: (): Value => value,
    set: (next: Value): void => {
      value = next;
    },
  };
}

function createDocument(input: {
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
}): { readonly opened: DocumentHandle; readonly start: (seed: string | undefined) => () => void } {
  const origin = crypto.randomUUID();
  let stop = new AbortController();
  let seeded = false;
  let version = 0;
  let applying = false;
  let pending: { readonly range: EditorChange["range"]; readonly text: string }[] = [];
  let sending: Promise<void> | undefined;
  let stale = false;
  let first = true;
  let latestText = "";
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

    if (current === undefined) return;
    applying = true;
    replaceContents(current, text);
    applying = false;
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

  const settle = (event: Events<"documents.open">): void => {
    if (event.dirty === true || sending !== undefined || stale || stop.signal.aborted) return;
    const current = input.editor();

    input.onClean?.(current?.getFile() === undefined ? latestText : current.getText());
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
    start(seed) {
      const session = new AbortController();
      const { signal } = session;

      stop = session;
      first = true;
      seeded = seed !== undefined;
      if (seed !== undefined) latestText = seed;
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

function useDocument(
  seed: string | undefined,
  input: Parameters<typeof createDocument>[0],
): DocumentHandle {
  const [session] = useState(() => createDocument(input));

  useMountEffect(() => session.start(seed));

  return session.opened;
}

/** A file tab's editor. It hands its {@linkcode DocumentHandle} to `onOpened` once the text loads. */
export function DocumentView({
  connection,
  folder,
  path,
  line,
  active = false,
  settings,
  onState,
  onOpened,
  onNavigate,
  onCursor,
  onSymbols,
  onReview,
  onRemoved,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly line?: number;
  readonly active?: boolean;
  readonly settings: DeviceSettings;
  readonly onState: (state: DocumentState) => void;
  readonly onOpened: (opened: DocumentHandle) => void;
  readonly onNavigate?: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onCursor?: (cursor: CursorLocation | null) => void;
  readonly onSymbols?: (symbols: readonly DocumentSymbol[]) => void;
  /** How many agents' edits wait for review in the file, or undefined while it has no entry. */
  readonly onReview?: (count: number | undefined) => void;
  /** Undo removed the file, which an agent made. */
  readonly onRemoved?: () => void;
}): ReactElement | null {
  const [attempt, setAttempt] = useState(0);

  return (
    <DocumentSession
      key={`${path}:${String(attempt)}`}
      connection={connection}
      folder={folder}
      path={path}
      line={line}
      active={active}
      settings={settings}
      onState={onState}
      onOpened={onOpened}
      onNavigate={onNavigate}
      onCursor={onCursor}
      onSymbols={onSymbols}
      onReview={onReview}
      onRemoved={onRemoved}
      onRetry={() => setAttempt((count) => count + 1)}
    />
  );
}

function DocumentSession({
  connection,
  folder,
  path,
  line,
  active,
  settings,
  onState,
  onOpened,
  onNavigate,
  onCursor,
  onSymbols,
  onReview,
  onRemoved,
  onRetry,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly line?: number;
  readonly active: boolean;
  readonly settings: DeviceSettings;
  readonly onState: (state: DocumentState) => void;
  readonly onOpened: (opened: DocumentHandle) => void;
  readonly onNavigate?: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onCursor?: (cursor: CursorLocation | null) => void;
  readonly onSymbols?: (symbols: readonly DocumentSymbol[]) => void;
  readonly onReview?: (count: number | undefined) => void;
  readonly onRemoved?: () => void;
  readonly onRetry: () => void;
}): ReactElement | null {
  const viewer = useRef<CodeViewHandle<undefined, undefined>>(null);
  const container = useRef<HTMLDivElement>(null);
  const markersRef = useRef<Marker[]>([]);
  const pendingFocusRef = useRef(active);
  const symbolTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [seed] = useState(() => readPrimed(folder, path));
  const [load, setLoad] = useState<DocumentLoad>(
    seed === undefined ? { kind: "loading" } : { kind: "ready", text: seed },
  );
  const [diagnosticItems, setDiagnosticItems] = useState<readonly DiagnosticItem[]>([]);
  const mode = useDisplayMode(settings);
  const codeFontSize = useDeviceSetting(settings.codeFontSize);
  const lineNumbers = useDeviceSetting(settings.fileLineNumbers);
  const wordWrap = useDeviceSetting(settings.fileWordWrap);

  const getEditor = (): Editor<"file"> | undefined => {
    const found = viewer.current?.getEditor(path);

    return found instanceof Editor && found.type === "file" ? found : undefined;
  };

  const [latestCallbacks] = useState(() =>
    latestValue({
      line,
      onState,
      onOpened,
      onNavigate,
      onCursor,
      onSymbols,
      onReview,
      onRemoved,
    }),
  );
  const review = useReviewSession({
    connection,
    folder,
    path,
    feed: use(ReviewFeedContext),
    editor: getEditor,
    viewer: () => viewer.current,
    onCount: (count) => latestCallbacks.get().onReview?.(count),
    onRemoved: () => latestCallbacks.get().onRemoved?.(),
  });

  const flushed = useRef<() => Promise<void>>(() => Promise.resolve());

  const intellisense = useIntellisense({
    connection,
    folder,
    path,
    flushed: () => flushed.current(),
    editor: getEditor,
    container: () => container.current,
    diagnostics: diagnosticItems,
    onNavigate: (target, inSplit) => latestCallbacks.get().onNavigate?.(target, inSplit),
    onSymbols: (symbols) => latestCallbacks.get().onSymbols?.(symbols),
  });

  const [latestIntellisense] = useState(() => latestValue(intellisense));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps callbacks and intellisense actions current for stable mount subscriptions and Pierre options
  useLayoutEffect(() => {
    latestCallbacks.set({
      line,
      onState,
      onOpened,
      onNavigate,
      onCursor,
      onSymbols,
      onReview,
      onRemoved,
    });
    latestIntellisense.set(intellisense);
  });

  const loadSymbolsNow = (): void => {
    clearTimeout(symbolTimer.current);
    symbolTimer.current = undefined;
    void latestIntellisense.get().actions.loadSymbols();
  };

  const scheduleSymbolsReload = (): void => {
    clearTimeout(symbolTimer.current);
    symbolTimer.current = setTimeout(() => {
      symbolTimer.current = undefined;
      void latestIntellisense.get().actions.loadSymbols();
    }, SYMBOL_RELOAD_DEBOUNCE_MS);
  };

  const announce = (handle: DocumentHandle): void => {
    latestCallbacks.get().onOpened(handle);
    latestCallbacks.get().onCursor?.({ line: Math.max(1, line ?? 1), column: 1 });
    loadSymbolsNow();
  };

  const opened = useDocument(seed, {
    connection,
    folder,
    path,
    editor: getEditor,
    viewer: () => viewer.current,
    actions: () => latestIntellisense.get().actions,
    onFocusRequest: () => {
      pendingFocusRef.current = !focusEditorWithoutScroll(
        getEditor(),
        viewer.current,
        latestCallbacks.get().line,
      );
    },
    onReady: (text, handle) => {
      review.opened(text);
      setLoad({ kind: "ready", text });
      announce(handle);
    },
    onError: (message) => setLoad({ kind: "error", message }),
    onState: (nextState) => {
      setDiagnosticItems(nextState.diagnostics.items);
      latestCallbacks.get().onState(nextState);
    },
    onMarkers: (nextMarkers) => {
      markersRef.current = nextMarkers;
    },
    onSymbolsStale: loadSymbolsNow,
    onClean: (text) => review.clean(text),
    review: () => review.handle,
  });

  useMountEffect(() => {
    review.bind({ save: () => opened.save(false), scrollToLine: (to) => opened.scrollToLine(to) });
    if (seed !== undefined) review.opened(seed);
    flushed.current = () => opened.flush();
    if (seed !== undefined) announce(opened);
    const stopReview = review.start();

    return () => {
      clearTimeout(symbolTimer.current);
      stopReview();
    };
  });

  if (load.kind === "loading") {
    return <div {...props(styles.loading)}>Loading…</div>;
  }

  if (load.kind === "error") {
    return (
      <div role="alert" {...props(styles.error)}>
        <p {...props(styles.errorPath)}>{path}</p>
        <p {...props(styles.errorMessage)}>{load.message}</p>
        <Button size="sm" variant="outline" onClick={onRetry}>
          Try Again
        </Button>
      </div>
    );
  }

  return (
    <DocumentCodeView
      path={path}
      line={line}
      active={active}
      initialText={load.text}
      opened={opened}
      viewer={viewer}
      container={container}
      markersRef={markersRef}
      pendingFocusRef={pendingFocusRef}
      intellisense={intellisense}
      mode={mode}
      codeFontSize={codeFontSize}
      lineNumbers={lineNumbers}
      wordWrap={wordWrap}
      semanticTokens={(signal) => connection.call("language.tokens", { folder, path }, { signal })}
      review={review}
      onCursor={onCursor}
      onEdited={scheduleSymbolsReload}
    />
  );
}

function DocumentCodeView({
  path,
  line,
  active,
  initialText,
  opened,
  viewer,
  container,
  markersRef,
  pendingFocusRef,
  intellisense,
  mode,
  codeFontSize,
  lineNumbers,
  wordWrap,
  semanticTokens,
  review,
  onCursor,
  onEdited,
}: {
  readonly path: string;
  readonly line: number | undefined;
  readonly active: boolean;
  readonly initialText: string;
  readonly opened: DocumentHandle;
  readonly viewer: RefObject<CodeViewHandle<undefined, undefined> | null>;
  readonly container: RefObject<HTMLDivElement | null>;
  readonly markersRef: RefObject<Marker[]>;
  readonly pendingFocusRef: RefObject<boolean>;
  readonly intellisense: IntellisenseController;
  readonly mode: ReturnType<typeof useDisplayMode>;
  readonly codeFontSize: number;
  readonly lineNumbers: boolean;
  readonly wordWrap: boolean;
  readonly semanticTokens: SemanticSource["fetch"];
  readonly review: ReviewSession;
  readonly onCursor: ((cursor: CursorLocation | null) => void) | undefined;
  readonly onEdited: () => void;
}): ReactElement {
  const pendingLine = useRef<number | undefined>(line);
  const highlighter = useEditorHighlighterOptions();
  const [latestView] = useState(() =>
    latestValue({ intellisense, onCursor, onEdited, mode, highlighter, line }),
  );

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps editor callbacks current while keeping Pierre editor options stable across renders
  useLayoutEffect(() => {
    latestView.set({ intellisense, onCursor, onEdited, mode, highlighter, line });
  });

  const [semantic] = useState(
    () =>
      new SemanticColoring({
        fetch: semanticTokens,
        flush: () => opened.flush(),
        version: () => opened.editor()?.getEditState()?.document.version,
        lineText: (index) => lineText(opened.editor(), index),
        colors: () => {
          const current = latestView.get();

          return editorSemanticColors({ mode: current.mode, theme: current.highlighter.theme });
        },
      }),
  );

  useMountEffect(() => () => semantic.dispose());

  // oxlint-disable-next-line nyte-code/no-direct-effect -- scrolls once CodeView mounts or when a new line target is requested
  useLayoutEffect(() => {
    if (line === undefined) return;
    if (viewer.current !== null) {
      pendingLine.current = undefined;
      viewer.current.scrollTo({
        type: "line",
        id: path,
        lineNumber: Math.max(1, line),
        align: "center",
      });
    } else {
      pendingLine.current = line;
    }
  }, [line, path, viewer]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- focuses CodeView on mount while this tab is active so keyboard scrolling works immediately
  useLayoutEffect(() => {
    if (!active || !pendingFocusRef.current) return;
    const current = opened.editor();

    pendingFocusRef.current = !focusEditorWithoutScroll(current, viewer.current, line);
  }, [active, line, opened, pendingFocusRef, viewer]);

  const [initialItems] = useState<readonly CodeViewItem<undefined>[]>(() => [
    {
      id: path,
      type: "file",
      edit: true,
      file: { name: path, contents: initialText, cacheKey: `${path}@0` },
    },
  ]);

  const [editorOptions] = useState<
    Omit<EditorOptions<EditorType, undefined, undefined>, "onChange">
  >(() => ({
    historyMaxEntries: 200,
    addCaretGesture: "alt-shift-click",
    indentUnit: indentUnit(path, initialText),
    autoClosePairs: true,
    keymap: EDITOR_KEYMAP,
    onSelectionChange: (selections) => {
      const current = latestView.get();

      current.intellisense.onSelectionChange();
      current.onCursor?.(cursorFromSelections(selections, opened.editor()));
      review.caretMoved(selections);
    },
    onAttach: (editor) => {
      if (markersRef.current.length > 0) editor.setMarkers(markersRef.current);
      if (editor.type === "file") {
        review.attached();
        if (pendingFocusRef.current) {
          pendingFocusRef.current = false;
          focusEditorWithoutScroll(editor, viewer.current, latestView.get().line);
        }
        const cursor = cursorFromSelections(editor.getViewState().selections, editor);

        if (cursor !== null) latestView.get().onCursor?.(cursor);
      }
    },
  }));

  const [runCommand] = useState(() => createEditorCommands(getShellBridge().platform));

  const [postRenderHandler] = useState(() => ({
    onPostRender: (...[node, file, phase]: [HTMLElement, ThemedFile, PostRenderPhase]): void => {
      if (phase === "unmount") return;
      applyDiffScopes(node);
      semantic.attach(node);
      latestView.get().intellisense.attach(node);
      adoptSheet(node, editorWidgetSheet());
      paintEditorTheme(node, file);
      adoptSheet(node, markerPopoverSuppressionSheet());
      review.attach(node);
      const targetLine = pendingLine.current;

      if (targetLine !== undefined && viewer.current !== null) {
        pendingLine.current = undefined;
        viewer.current.scrollTo({
          type: "line",
          id: path,
          lineNumber: Math.max(1, targetLine),
          align: "center",
        });
      }
    },
  }));

  const [tokenHandlers] = useState<IntellisenseController["tokenHandlers"]>(() => ({
    onTokenEnter: (...event) => latestView.get().intellisense.tokenHandlers.onTokenEnter(...event),
    onTokenLeave: (...event) => latestView.get().intellisense.tokenHandlers.onTokenLeave(...event),
    onTokenClick: (...event) => latestView.get().intellisense.tokenHandlers.onTokenClick(...event),
  }));

  const [renderAnnotation] = useState(
    () =>
      (...[annotation]: CodeViewAnnotationArgs<undefined>): ReactElement => (
        <ReviewAnnotation session={review} line={annotation.lineNumber} />
      ),
  );

  const viewOptions: CodeViewReactOptions<undefined, undefined> = {
    ...editorViewOptions({
      theme: mode,
      lineNumbers,
      wordWrap,
      codeFontSize,
    }),
    ...highlighter,
    useTokenTransformer: true,
    ...postRenderHandler,
    ...tokenHandlers,
  };

  return (
    <div
      ref={container}
      {...reviewPointerHandlers(review)}
      onKeyDownCapture={(event) => {
        if (fromReviewUi(event)) return;
        intellisense.onKeyDown(event);

        if (!event.isPropagationStopped() && runCommand(event.nativeEvent, opened.editor())) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      {...props(styles.document)}
    >
      <CodeView
        ref={viewer}
        disableWorkerPool
        className={props(diffStyles.patch, styles.code).className}
        initialItems={initialItems}
        editorOptions={editorOptions}
        options={viewOptions}
        onScroll={() => intellisense.onScroll()}
        renderAnnotation={renderAnnotation}
        onItemEditChange={(event) => {
          opened.edited(event.changes);
          review.edited();
          semantic.edited(event.changes);
          intellisense.onEditChange(event.changes);
          const editor = opened.editor();
          const cursor = cursorFromSelections(editor?.getViewState().selections, editor);

          if (cursor !== null) onCursor?.(cursor);
          onEdited();
        }}
        onItemEditComplete={(event, _item, next) => {
          if (!("file" in event)) return "reject";
          event.file.cacheKey = `${path}@${String(next.version)}`;

          return "accept";
        }}
      />
      <IntellisensePopups {...intellisense.popupProps} />
      <FileReviewBar session={review} path={path} />
    </div>
  );
}

const styles = create({
  document: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
  },
  loading: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flex: 1,
    color: role.contentTertiary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
  code: {
    "--diffs-min-number-column-width": "initial",
    "--diffs-fg-number-override": "initial",
    overflow: "auto",
    flex: 1,
    height: "100%",
    minWidth: 0,
    minHeight: 0,
  },
  error: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s2,
    flex: 1,
    padding: space.s6,
    textAlign: "center",
  },
  errorPath: {
    margin: 0,
    maxWidth: 420,
    color: role.contentPrimary,
    fontFamily: type.fontMono,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    overflowWrap: "break-word",
  },
  errorMessage: {
    margin: 0,
    maxWidth: 420,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingBase,
    overflowWrap: "break-word",
    textWrap: "pretty",
  },
});
