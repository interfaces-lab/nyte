import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { Events } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import type { PostRenderPhase } from "@nyte-ai/ui/diffs";
import { Editor } from "@nyte-ai/ui/diffs/edit";
import type {
  EditorChange,
  EditorOptions,
  EditorSelection,
  EditorType,
  Marker,
} from "@nyte-ai/ui/diffs/edit";
import { CodeView } from "@nyte-ai/ui/diffs/react";
import type { CodeViewHandle, CodeViewItem, CodeViewReactOptions } from "@nyte-ai/ui/diffs/react";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEditorHighlighterOptions } from "@nyte-ai/ui/worker-pool";
import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { applyDiffScopes } from "../diff/diff-view.tsx";
import { diffStyles } from "../diff/diff.stylex.ts";
import { EDITOR_KEYMAP } from "../editor/editor-keymap.ts";
import { editorViewOptions, editorWidgetSheet } from "../editor/editor-view-options.ts";
import { indentUnit, TAB_COLUMNS, visualColumn } from "../editor/indentation.ts";
import { replaceContents } from "../editor/outside-edits.ts";
import { useDisplayMode } from "./appearance.ts";
import { errorMessage } from "./format.ts";
import { useIntellisense } from "./intellisense.ts";
import type { IntellisenseController } from "./intellisense.ts";
import { parseLspDiagnostics } from "./lsp.ts";
import type { DefinitionTarget, DiagnosticItem } from "./lsp.ts";
import { editorSemanticColors, SemanticColoring } from "./semantic-paint.ts";
import type { SemanticSource } from "./semantic-paint.ts";
import type { DocumentSymbol } from "./symbols.ts";
import { IntellisensePopups } from "./popups.tsx";
import { useDeviceSetting } from "./settings/device.ts";
import type { DeviceSettings } from "./settings/device.ts";
import type { CursorLocation } from "./status-bar.tsx";

const ORIGIN = crypto.randomUUID();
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

export interface DocumentHandle {
  edited(changes: readonly EditorChange[]): void;
  flush(): Promise<void>;
  save(overwrite: boolean): Promise<void>;
  editor(): Editor<"file"> | undefined;
  lineCount(): number;
  format(): Promise<void>;
  rename(): void;
  goToDefinition(): void;
  findReferences(): void;
  codeActions(): void;
  triggerCompletion(): void;
  scrollToLine(line: number, column?: number): void;
  stop(): void;
}

type DocumentLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly text: string; readonly opened: DocumentHandle }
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

let suppressMarkerPopoverSheet: CSSStyleSheet | undefined;

function markerPopoverSuppressionSheet(): CSSStyleSheet {
  if (suppressMarkerPopoverSheet === undefined) {
    suppressMarkerPopoverSheet = new CSSStyleSheet();
    suppressMarkerPopoverSheet.replaceSync("[data-marker-popover] { display: none !important; }");
  }

  return suppressMarkerPopoverSheet;
}

function adoptSheet(host: HTMLElement, sheet: CSSStyleSheet): void {
  const root = host.shadowRoot;

  if (root === null || root.adoptedStyleSheets.includes(sheet)) return;
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}

function cursorFromSelections(
  selections: readonly EditorSelection[] | undefined,
  editor: Pick<Editor, "getLineText"> | undefined,
): CursorLocation | null {
  const primary = selections?.at(-1);

  if (primary === undefined) return null;
  const head = primary.direction === -1 ? primary.start : primary.end;
  const lineText = editor?.getLineText(head.line);
  const column =
    lineText === undefined
      ? head.character + 1
      : visualColumn(lineText, head.character, TAB_COLUMNS) + 1;

  return { line: head.line + 1, column };
}

function countTextLines(text: string): number {
  if (text === "") return 0;

  return text.split("\n").length;
}

function openDocument(input: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly editor: () => Editor<"file"> | undefined;
  readonly viewer: () => CodeViewHandle<undefined, undefined> | null;
  readonly actions: () => IntellisenseController["actions"];
  readonly onReady: (text: string, opened: DocumentHandle) => void;
  readonly onError: (message: string) => void;
  readonly onState: (state: DocumentState) => void;
  readonly onMarkers: (markers: Marker[]) => void;
  readonly onSymbolsStale: () => void;
}): () => void {
  const stop = new AbortController();
  let version = 0;
  let applying = false;
  let sending = Promise.resolve();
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
    state = { ...state, ...next };
    input.onState(state);
  };

  const take = (text: string): void => {
    latestText = text;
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

  const opened: DocumentHandle = {
    edited(changes) {
      if (applying || stop.signal.aborted) return;
      const base = version;
      version += 1;

      sending = sending
        .then(() => {
          if (stop.signal.aborted) return undefined;

          return input.connection.call(
            "documents.change",
            {
              folder: input.folder,
              path: input.path,
              version: base,
              origin: ORIGIN,
              changes: changes
                .toSorted((firstChange, secondChange) => secondChange.start - firstChange.start)
                .map((change) => ({ range: change.range, text: change.text })),
            },
            { signal: stop.signal },
          );
        })
        .then(
          () => undefined,
          (cause: unknown) => {
            if (stop.signal.aborted) return undefined;
            if (cause instanceof ServerError && cause.code === "conflict") {
              return resync().catch(() => undefined);
            }

            return undefined;
          },
        );
    },
    flush: () => sending,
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

      return countTextLines(current?.getText() ?? latestText);
    },
    format: () => input.actions().formatDocument(),
    rename: () => input.actions().startRename(),
    goToDefinition: () => input.actions().goToDefinition(),
    findReferences: () => input.actions().findReferences(),
    codeActions: () => input.actions().openCodeActions(),
    triggerCompletion: () => input.actions().triggerCompletion(),
    scrollToLine(line, column) {
      const targetLine = Math.max(1, line);

      input.viewer()?.scrollTo({
        type: "line",
        id: input.path,
        lineNumber: targetLine,
        align: "center",
      });

      const current = input.editor();

      if (current === undefined) return;
      const doc = current.getEditState()?.document;
      const maxLine = doc === undefined ? targetLine - 1 : Math.max(0, doc.lineCount - 1);
      const zeroLine = Math.min(maxLine, targetLine - 1);
      const lineLength = doc?.getLineLength(zeroLine) ?? 0;
      const zeroColumn = column === undefined ? 0 : Math.max(0, Math.min(lineLength, column - 1));

      current.setSelections([
        {
          start: { line: zeroLine, character: zeroColumn },
          end: { line: zeroLine, character: zeroColumn },
          direction: "none",
        },
      ]);
      current.focus();
    },
    stop: () => stop.abort(),
  };

  const follow = (event: Events<"documents.open">): void => {
    publish({
      dirty: event.dirty === true,
      deleted: event.disk === "absent",
      conflict: event.conflict === true,
    });

    if (event.snapshot === true) {
      version = event.version;
      latestText = event.text ?? "";

      if (first) {
        first = false;
        input.onReady(latestText, opened);
      } else {
        take(latestText);
        input.onSymbolsStale();
      }

      return;
    }

    if (event.origin === ORIGIN || event.changes === undefined) {
      version = Math.max(version, event.version);

      return;
    }

    const current = input.editor();

    applying = true;

    for (const change of event.changes) {
      if (current === undefined) break;

      if (change.range === undefined) replaceContents(current, change.text);
      else current.applyEdits([{ range: change.range, newText: change.text }]);
    }

    applying = false;
    version = event.version;
    input.onSymbolsStale();
  };

  void (async () => {
    for await (const event of input.connection.watch(
      "documents.open",
      { folder: input.folder, path: input.path },
      { signal: stop.signal },
    )) {
      follow(event);
    }
  })().catch((cause: unknown) => {
    if (stop.signal.aborted) return;
    if (first) input.onError(errorMessage(cause));
  });

  void (async () => {
    for await (const event of input.connection.watch(
      "language.diagnostics",
      { folder: input.folder, path: input.path },
      { signal: stop.signal },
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

  return () => stop.abort();
}

export function DocumentView({
  connection,
  folder,
  path,
  line,
  settings,
  onState,
  onOpened,
  onNavigate,
  onCursor,
  onSymbols,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly line?: number;
  readonly settings: DeviceSettings;
  readonly onState: (state: DocumentState) => void;
  readonly onOpened: (opened: DocumentHandle) => void;
  readonly onNavigate?: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onCursor?: (cursor: CursorLocation | null) => void;
  readonly onSymbols?: (symbols: readonly DocumentSymbol[]) => void;
}): ReactElement | null {
  const [attempt, setAttempt] = useState(0);

  return (
    <DocumentSession
      key={`${path}:${String(attempt)}`}
      connection={connection}
      folder={folder}
      path={path}
      line={line}
      settings={settings}
      onState={onState}
      onOpened={onOpened}
      onNavigate={onNavigate}
      onCursor={onCursor}
      onSymbols={onSymbols}
      onRetry={() => setAttempt((count) => count + 1)}
    />
  );
}

function DocumentSession({
  connection,
  folder,
  path,
  line,
  settings,
  onState,
  onOpened,
  onNavigate,
  onCursor,
  onSymbols,
  onRetry,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly line?: number;
  readonly settings: DeviceSettings;
  readonly onState: (state: DocumentState) => void;
  readonly onOpened: (opened: DocumentHandle) => void;
  readonly onNavigate?: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onCursor?: (cursor: CursorLocation | null) => void;
  readonly onSymbols?: (symbols: readonly DocumentSymbol[]) => void;
  readonly onRetry: () => void;
}): ReactElement | null {
  const viewer = useRef<CodeViewHandle<undefined, undefined>>(null);
  const container = useRef<HTMLDivElement>(null);
  const markersRef = useRef<Marker[]>([]);
  const symbolTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [load, setLoad] = useState<DocumentLoad>({ kind: "loading" });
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
      onState,
      onOpened,
      onNavigate,
      onCursor,
      onSymbols,
    }),
  );

  const intellisense = useIntellisense({
    connection,
    folder,
    path,
    editor: getEditor,
    container: () => container.current,
    diagnostics: diagnosticItems,
    onNavigate: (target, inSplit) => latestCallbacks.get().onNavigate?.(target, inSplit),
    onSymbols: (symbols) => latestCallbacks.get().onSymbols?.(symbols),
  });

  const [latestIntellisense] = useState(() => latestValue(intellisense));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps callbacks and intellisense actions current for stable mount subscriptions and Pierre options
  useLayoutEffect(() => {
    latestCallbacks.set({ onState, onOpened, onNavigate, onCursor, onSymbols });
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

  useMountEffect(() => {
    const stop = openDocument({
      connection,
      folder,
      path,
      editor: getEditor,
      viewer: () => viewer.current,
      actions: () => latestIntellisense.get().actions,
      onReady: (text, opened) => {
        setLoad({ kind: "ready", text, opened });
        latestCallbacks.get().onOpened(opened);
        latestCallbacks.get().onCursor?.({ line: Math.max(1, line ?? 1), column: 1 });
        loadSymbolsNow();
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
    });

    return () => {
      clearTimeout(symbolTimer.current);
      stop();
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
      initialText={load.text}
      opened={load.opened}
      viewer={viewer}
      container={container}
      markersRef={markersRef}
      intellisense={intellisense}
      mode={mode}
      codeFontSize={codeFontSize}
      lineNumbers={lineNumbers}
      wordWrap={wordWrap}
      semanticTokens={(signal) => connection.call("language.tokens", { folder, path }, { signal })}
      onCursor={onCursor}
      onEdited={scheduleSymbolsReload}
    />
  );
}

function DocumentCodeView({
  path,
  line,
  initialText,
  opened,
  viewer,
  container,
  markersRef,
  intellisense,
  mode,
  codeFontSize,
  lineNumbers,
  wordWrap,
  semanticTokens,
  onCursor,
  onEdited,
}: {
  readonly path: string;
  readonly line: number | undefined;
  readonly initialText: string;
  readonly opened: DocumentHandle;
  readonly viewer: RefObject<CodeViewHandle<undefined, undefined> | null>;
  readonly container: RefObject<HTMLDivElement | null>;
  readonly markersRef: RefObject<Marker[]>;
  readonly intellisense: IntellisenseController;
  readonly mode: ReturnType<typeof useDisplayMode>;
  readonly codeFontSize: number;
  readonly lineNumbers: boolean;
  readonly wordWrap: boolean;
  readonly semanticTokens: SemanticSource["fetch"];
  readonly onCursor: ((cursor: CursorLocation | null) => void) | undefined;
  readonly onEdited: () => void;
}): ReactElement {
  const pendingLine = useRef<number | undefined>(line);
  const highlighter = useEditorHighlighterOptions();
  const [latestView] = useState(() =>
    latestValue({ intellisense, onCursor, onEdited, mode, highlighter }),
  );

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps editor callbacks current while keeping Pierre editor options stable across renders
  useLayoutEffect(() => {
    latestView.set({ intellisense, onCursor, onEdited, mode, highlighter });
  });

  const [semantic] = useState(
    () =>
      new SemanticColoring({
        fetch: semanticTokens,
        flush: () => opened.flush(),
        version: () => opened.editor()?.getEditState()?.document.version,
        lineText: (index) => opened.editor()?.getLineText(index),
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
    },
    onAttach: (editor) => {
      if (markersRef.current.length > 0) editor.setMarkers(markersRef.current);
      if (editor.type === "file") {
        const cursor = cursorFromSelections(editor.getViewState().selections, editor);

        if (cursor !== null) latestView.get().onCursor?.(cursor);
      }
    },
  }));

  const [postRenderHandler] = useState(() => ({
    onPostRender: (...[node, , phase]: [HTMLElement, unknown, PostRenderPhase]): void => {
      if (phase === "unmount") return;
      applyDiffScopes(node);
      semantic.attach(node);
      adoptSheet(node, editorWidgetSheet());
      adoptSheet(node, markerPopoverSuppressionSheet());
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

  const viewOptions: CodeViewReactOptions<undefined, undefined> = {
    ...editorViewOptions({
      theme: mode,
      lineNumbers,
      wordWrap,
      codeFontSize,
      highlighter,
    }),
    useTokenTransformer: true,
    ...postRenderHandler,
    ...intellisense.tokenHandlers,
  };

  return (
    <div ref={container} onKeyDownCapture={intellisense.onKeyDown} {...props(styles.document)}>
      <CodeView
        ref={viewer}
        disableWorkerPool
        className={props(diffStyles.patch, styles.code).className}
        initialItems={initialItems}
        editorOptions={editorOptions}
        options={viewOptions}
        onScroll={() => intellisense.onScroll()}
        onItemEditChange={(event) => {
          opened.edited(event.changes);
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
