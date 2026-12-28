import type { Connection } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import type { LanguageOff } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import type { PostRenderPhase, SupportedLanguages } from "@nyte-ai/ui/diffs";
import type { Editor, EditorOptions, EditorType, Marker } from "@nyte-ai/ui/diffs/edit";
import { CodeView } from "@nyte-ai/ui/diffs/react";
import type {
  CodeViewAnnotationArgs,
  CodeViewHandle,
  CodeViewItem,
  CodeViewReactOptions,
} from "@nyte-ai/ui/diffs/react";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { use, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { applyDiffScopes } from "../shared/diff-view.tsx";
import { diffStyles } from "../shared/diff.stylex.ts";
import { useCodeFolding } from "../editing/code-folding.ts";
import type { CodeFolding } from "../editing/code-folding.ts";
import { FoldControls } from "../editing/fold-controls.tsx";
import { createEditorCommands } from "../editing/editor-commands.ts";
import {
  editorViewOptions,
  editorWidgetSheet,
  paintEditorTheme,
} from "../editing/editor-view-options.ts";
import type { ThemedFile } from "../editing/editor-view-options.ts";
import { lineText } from "../editing/line-text.ts";
import { createTabKey } from "../editing/tab-key.ts";
import { MarkdownDocument } from "../editing/markdown-document.tsx";
import { opensAsMarkdown } from "../editing/markdown-parse.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { openExternal } from "../lib/open-external.ts";
import { absolutePath, fileAddress, workspaceFile } from "../workbench/paths.ts";
import { useDisplayMode } from "./appearance.ts";
import { useIntellisense } from "../language/intellisense.ts";
import type { IntellisenseController } from "../language/intellisense.ts";
import { requestFoldingRanges } from "../language/folding-ranges.ts";
import { diagnosticMarkers } from "../language/lsp.ts";
import type { DefinitionTarget, DiagnosticItem } from "../language/lsp.ts";
import { RunProblemsContext } from "./run-problems.ts";
import { editorSemanticColors, SemanticColoring } from "./semantic-paint.ts";
import type { SemanticSource } from "./semantic-paint.ts";
import { servedLanguage } from "../language/languages.ts";
import type { DocumentSymbol } from "../language/symbols.ts";
import { useEditorHighlighterOptions } from "../editing/syntax-themes.ts";
import { IntellisensePopups } from "../language/popups.tsx";
import { ReviewFeedContext } from "./review-feed.ts";
import type { ReviewSession } from "./review-session.ts";
import {
  FileReviewBar,
  fromReviewUi,
  ReviewAnnotation,
  reviewPointerHandlers,
  useReviewSession,
} from "./review-view.tsx";
import { BreakpointFields, GutterBreakpoints } from "./debug-view.tsx";
import { DebuggerContext } from "./debugger.ts";
import { useDocumentMarks } from "./document-marks.ts";
import type { DocumentMarks } from "./document-marks.ts";
import { TestRunsContext } from "./test-runs.ts";
import { FailureNotes, GutterTests } from "./test-view.tsx";
import { useDeviceSetting } from "./settings/device.ts";
import type { DeviceSettings } from "./settings/device.ts";
import type { CursorLocation } from "./status-bar.tsx";
import { cursorFromSelections, focusEditorWithoutScroll, placeOn } from "./document-dom.ts";
import type { TextPlace } from "./document-dom.ts";
import { keepDiagnostics } from "../language/diagnostics.ts";
import { LanguageOffBar } from "../language/language-off.tsx";
import type { DocumentDiagnostics } from "../language/diagnostics.ts";
import {
  adoptSheet,
  fileEditor,
  fileEditorOptions,
  latestValue,
  showMarkers,
} from "../editing/pierre-editor.ts";
import { useDocumentHandle } from "./document-handle.ts";
import type { DocumentHandle, MarkdownView } from "./document-handle.ts";
import { takePrimed } from "./document-prime.ts";
import { baseName } from "./format.ts";
import { lspLanguageId } from "../editing/code-languages.ts";
import { useFileLanguage } from "../editing/file-languages.ts";
import { fileSymbols } from "./file-symbols.ts";
import { movedFiles } from "./moved-files.ts";
import { NO_OUTLINE, outlineUnavailable } from "./outline-unavailable.ts";
import { unsavedText } from "./unsaved-text.ts";
import { useDocumentSession } from "../editing/document-session.ts";
import type { DocumentState } from "../editing/document-session.ts";
import { errorMessage } from "../../shared/error-message.ts";

const SYMBOL_RELOAD_DEBOUNCE_MS = 500;

type DocumentLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "ready" }
  | { readonly kind: "error"; readonly message: string };

interface DocumentViewProps {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  /** For a path outside the folder, which is only read: the file in the folder that led there. */
  readonly from?: string | undefined;
  readonly line?: number;
  readonly active?: boolean;
  readonly settings: DeviceSettings;
  readonly onState: (state: DocumentState) => void;
  readonly onDiagnostics: (diagnostics: DocumentDiagnostics) => void;
  readonly onOpened: (opened: DocumentHandle) => void;
  readonly onNavigate?: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onCursor?: (cursor: CursorLocation | null) => void;
  readonly onSymbols?: (symbols: readonly DocumentSymbol[]) => void;
  readonly onReview?: (count: number | undefined) => void;
  readonly onRemoved?: () => void;
  readonly view?: MarkdownView;
  readonly onViewChange?: (view: MarkdownView) => void;
  readonly onOpenFile?: (path: string) => void;
}

export function DocumentView(input: DocumentViewProps): ReactElement | null {
  const [attempt, setAttempt] = useState(0);

  const document = (
    <DocumentSession
      key={`${input.path}:${String(attempt)}`}
      {...input}
      onRetry={() => setAttempt((count) => count + 1)}
    />
  );

  return input.path.startsWith("/") ? (
    <TestRunsContext value={null}>
      <DebuggerContext value={null}>{document}</DebuggerContext>
    </TestRunsContext>
  ) : (
    document
  );
}

function DocumentSession(
  input: DocumentViewProps & { readonly onRetry: () => void },
): ReactElement | null {
  const { connection, folder, path, from, line, active = false, settings, view } = input;
  const outside = path.startsWith("/");
  const address = fileAddress(absolutePath(path, folder), folder);
  const viewer = useRef<CodeViewHandle<undefined, undefined>>(null);
  const container = useRef<HTMLDivElement>(null);
  const documentRoot = useRef<HTMLDivElement>(null);
  const [jump, setJump] = useState<number>();
  const markersRef = useRef<Marker[]>([]);
  const symbolTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [primed] = useState(() => takePrimed(folder, path));
  const opening = primed?.opening;
  const takesFocus = active && primed?.focus !== false;
  const pendingFocusRef = useRef(takesFocus);
  const [seed] = useState(() => opening?.text());
  const [load, setLoad] = useState<DocumentLoad>(
    seed === undefined ? { kind: "loading" } : { kind: "ready" },
  );
  const [reported, setReported] = useState<readonly DiagnosticItem[]>([]);
  const [off, setOff] = useState<LanguageOff>();
  const { during } = use(RunProblemsContext);
  const diagnosticItems = reported.map((item) => {
    const runs = during(item);

    return runs === undefined ? item : { ...item, during: runs };
  });
  const mode = useDisplayMode(settings);
  const language = useFileLanguage(absolutePath(path, folder))?.id;
  const codeFontSize = useDeviceSetting(settings.codeFontSize);
  const lineNumbers = useDeviceSetting(settings.fileLineNumbers);
  const wordWrap = useDeviceSetting(settings.fileWordWrap);

  const getEditor = (): Editor<"file"> | undefined => fileEditor(viewer.current, path);

  const [latestCallbacks] = useState(() => latestValue(input));
  const runs = use(TestRunsContext);
  const marks = useDocumentMarks(
    path,
    () => viewer.current,
    (at) => {
      const { lineCount } = getEditor()?.getEditState()?.document ?? { lineCount: 0 };

      return at > lineCount ? undefined : lineText(getEditor(), at - 1);
    },
  );
  const { annotations, tests, debug } = marks;
  const unsaved = useRef(false);
  const review = useReviewSession({
    connection,
    folder,
    path,
    feed: use(ReviewFeedContext),
    editor: getEditor,
    annotations,
    onCount: (count) => latestCallbacks.get().onReview?.(count),
    onRemoved: () => latestCallbacks.get().onRemoved?.(),
    text: () => session.text(),
    onShowSource: () => {
      if (latestCallbacks.get().view === "document") {
        latestCallbacks.get().onViewChange?.("source");
      }
    },
  });

  const flushed = useRef<() => Promise<void>>(() => Promise.resolve());
  const assigned = useRef<Promise<unknown>>(Promise.resolve());

  const folding = useCodeFolding(
    {
      fetch: (signal) =>
        requestFoldingRanges({
          connection,
          folder,
          path,
          through: outside ? from : undefined,
          flushed: () => flushed.current(),
          signal,
          lineText: (at) => lineText(getEditor(), at),
        }),
      editor: getEditor,
    },
    marks.slots,
  );

  const intellisense = useIntellisense({
    connection,
    folder,
    path,
    through: outside ? from : undefined,
    flushed: () => flushed.current(),
    editor: getEditor,
    container: () => container.current,
    diagnostics: diagnosticItems,
    active,
    onNavigate: (target, inSplit) => latestCallbacks.get().onNavigate?.(target, inSplit),
    onSymbols: (symbols, unavailable) => {
      const found = symbols.length > 0 ? symbols : fileSymbols(path, session.text());

      outlineUnavailable.set(
        path,
        found.length > 0 || unavailable === undefined || opensAsMarkdown(path)
          ? undefined
          : servedLanguage(path) === undefined
            ? NO_OUTLINE
            : unavailable,
      );
      latestCallbacks.get().onSymbols?.(found);
    },
  });

  const [latestIntellisense] = useState(() => latestValue(intellisense));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps callbacks and intellisense actions current for stable mount subscriptions and Pierre options
  useLayoutEffect(() => {
    latestCallbacks.set(input);
    latestIntellisense.set(intellisense);
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the editor's underlines are its own, set as problems come and as the runs they appeared during end
  useLayoutEffect(() => {
    const markers = diagnosticMarkers(diagnosticItems);

    markersRef.current = markers;
    showMarkers(getEditor(), markers);
    folding.showProblems(markers);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- getEditor reads a ref
  }, [diagnosticItems]);

  const loadSymbolsNow = (): void => {
    clearTimeout(symbolTimer.current);
    symbolTimer.current = undefined;
    void latestIntellisense.get().actions.loadSymbols();
    runs?.relist(path);
  };

  const scheduleSymbolsReload = (): void => {
    clearTimeout(symbolTimer.current);
    symbolTimer.current = setTimeout(() => {
      symbolTimer.current = undefined;
      void latestIntellisense.get().actions.loadSymbols();
      runs?.relist(path);
    }, SYMBOL_RELOAD_DEBOUNCE_MS);
  };

  const openLinked = async (target: string): Promise<void> => {
    const inside = workspaceFile(target, [folder]);
    const { folder: isFolder = false } =
      inside === undefined
        ? {}
        : await connection.call("files.stat", { path: target }).catch(() => ({ folder: false }));

    if (inside !== undefined && !isFolder) {
      latestCallbacks.get().onOpenFile?.(inside.relative);

      return;
    }
    toast.add({
      type: "error",
      title: `Couldn’t open ${baseName(target)}`,
      description: isFolder ? "It is a folder." : `It isn’t in ${baseName(folder)}.`,
    });
  };

  const announced = useRef<() => void>(() => undefined);

  const session = useDocumentSession({
    connection,
    ...address,
    editor: getEditor,
    ...(opening === undefined ? {} : { opening }),
    onReady: (text) => {
      review.opened(text);
      debug?.ready(text);
      setLoad({ kind: "ready" });
      announced.current();
    },
    onError: (cause) => setLoad({ kind: "error", message: errorMessage(cause) }),
    onState: (state) => {
      unsaved.current = state.dirty;
      runs?.text(path, state);
      review.conflicted(state.conflict);
      latestCallbacks.get().onState(state);
    },
    onReplaced: loadSymbolsNow,
    onClean: (text) => {
      unsaved.current = false;
      review.clean(text);
    },
    onBase: (text) => review.clean(text),
    onMoved: (to) => movedFiles.tell(path, to),
    onRefused: (cause) =>
      toast.add({
        type: "error",
        title: `Couldn’t send the change to ${baseName(path)}`,
        description: cause.message,
      }),
  });

  const opened = useDocumentHandle({
    connection,
    path,
    session,
    editor: getEditor,
    viewer: () => viewer.current,
    actions: () => latestIntellisense.get().actions,
    onSaved: loadSymbolsNow,
    onFocusRequest: () => {
      if (latestCallbacks.get().view === "document") {
        documentRoot.current
          ?.querySelector<HTMLElement>("[contenteditable='true']")
          ?.focus({ preventScroll: true });

        return;
      }

      pendingFocusRef.current = !focusEditorWithoutScroll(
        getEditor(),
        viewer.current,
        placeOn(latestCallbacks.get().line, primed?.place),
      );
    },
    review: () => review.handle,
    debug: () => debug,
    folding,
    reveal: (target) => {
      const current = latestCallbacks.get();

      if (current.view !== "document") return false;
      const headings = fileSymbols(path, session.text());
      const shown = documentRoot.current?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? [];
      const heading = shown[headings.findIndex((symbol) => symbol.line === target)];

      if (heading !== undefined && shown.length === headings.length) {
        heading.scrollIntoView({ block: "start" });

        return true;
      }
      setJump(target);
      pendingFocusRef.current = true;
      current.onViewChange?.("source");

      return true;
    },
  });

  const announce = (): void => {
    latestCallbacks.get().onOpened(opened);
    latestCallbacks
      .get()
      .onCursor?.(
        latestCallbacks.get().view === "document"
          ? null
          : { line: Math.max(1, line ?? 1), column: 1 },
      );
    void latestIntellisense.get().actions.loadSymbols();
  };

  useMountEffect(() => {
    review.bind({
      atVersion: opened.atVersion,
      scrollToLine: (to) => opened.scrollToLine(to),
    });
    if (seed !== undefined) {
      review.opened(seed);
      debug?.ready(seed);
    }
    flushed.current = () => Promise.all([opened.flush(), assigned.current]).then(() => undefined);
    announced.current = announce;
    if (seed !== undefined) announce();
    const stopUnsaved = unsavedText.follow(session);
    const stopAutoSave = outside ? undefined : session.autoSave(opened.ask.autoSave);
    const stopReview = review.start();
    const stopTests = tests?.start();
    const stopDebug = debug?.start();
    const closeTests = runs?.opened(path, {
      save: () => (unsaved.current ? opened.save(false) : Promise.resolve()),
    });
    return () => {
      clearTimeout(symbolTimer.current);
      stopUnsaved();
      stopAutoSave?.();
      stopReview();
      stopTests?.();
      stopDebug?.();
      marks.slots.stop();
      closeTests?.();
    };
  });

  const followed = useRef(false);
  const started = useConnectionState(connection, (state) =>
    state.kind === "open" ? state.server.started_at : undefined,
  );
  const reloadSymbols = useEffectEvent(() => loadSymbolsNow());
  const showProblems = useEffectEvent((found: DocumentDiagnostics, wasOff: boolean): void => {
    setReported(found.items);
    setOff(found.off);
    if (wasOff && found.off === undefined) loadSymbolsNow();
    latestCallbacks.get().onDiagnostics(found);
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the server serves the file as the language chosen for it, and its problems are followed again as that language
  useEffect(() => {
    if (outside || started === undefined) return undefined;
    const stop = new AbortController();
    let wasOff = false;

    const again = followed.current;

    if (again) showProblems({ errors: 0, warnings: 0, items: [] }, false);
    followed.current = true;
    const serving = connection.supports("language.assign")
      ? connection
          .call(
            "language.assign",
            { folder, path, ...(language !== undefined && { language: lspLanguageId(language) }) },
            { signal: stop.signal },
          )
          .catch(() => undefined)
      : Promise.resolve();

    assigned.current = serving;
    void serving.then(() => {
      if (again && !stop.signal.aborted) reloadSymbols();
      return keepDiagnostics(connection, { folder, path }, stop.signal, (found) => {
        showProblems(found, wasOff);
        wasOff = found.off !== undefined;
      });
    });

    return () => stop.abort();
  }, [connection, folder, path, outside, language, started]);

  if (load.kind === "loading") {
    return <div {...props(styles.loading)}>Loading…</div>;
  }

  if (load.kind === "error") {
    return (
      <div role="alert" {...props(styles.error)}>
        <p {...props(styles.errorPath)}>{path}</p>
        <p {...props(styles.errorMessage)}>{load.message}</p>
        <Button size="sm" variant="outline" onClick={input.onRetry}>
          Try Again
        </Button>
      </div>
    );
  }

  if (view === "document") {
    return (
      <div ref={documentRoot} {...props(styles.document)}>
        <MarkdownDocument
          buffer={{
            text: session.text,
            subscribe: session.subscribe,
            edit: (contents) => {
              session.edit(contents);
              review.edited();
              scheduleSymbolsReload();
            },
          }}
          path={absolutePath(path, folder)}
          label={path}
          folder={folder}
          autoFocus={takesFocus}
          onOpenFile={(file) => {
            void openLinked(file.path);
          }}
          onOpenUrl={(url) => openExternal(url)}
        />
        <FileReviewBar session={review} path={path} inSource={false} />
      </div>
    );
  }

  return (
    <div {...props(styles.document)}>
      {off !== undefined && <LanguageOffBar connection={connection} off={off} />}
      <DocumentCodeView
        key={language}
        path={path}
        language={language}
        languageOff={off !== undefined}
        line={jump ?? line}
        place={primed?.place}
        active={active}
        readText={session.text}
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
        semanticTokens={(signal) =>
          outside
            ? Promise.resolve({ types: [], modifiers: [], data: [] })
            : assigned.current.then(() =>
                connection.call("language.tokens", { folder, path }, { signal }),
              )
        }
        readOnly={outside}
        review={review}
        marks={marks}
        folding={folding}
        onCursor={input.onCursor}
        onEdited={() => {
          unsaved.current = true;
          scheduleSymbolsReload();
        }}
        onUnmount={session.keep}
      />
    </div>
  );
}

function DocumentCodeView({
  path,
  language,
  line,
  place,
  active,
  readText,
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
  languageOff,
  readOnly,
  review,
  marks,
  folding,
  onCursor,
  onEdited,
  onUnmount,
}: {
  readonly path: string;
  readonly language: SupportedLanguages | undefined;
  readonly line: number | undefined;
  readonly place: TextPlace | undefined;
  readonly active: boolean;
  readonly readText: () => string;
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
  readonly languageOff: boolean;
  readonly readOnly: boolean;
  readonly review: ReviewSession;
  readonly marks: DocumentMarks;
  readonly folding: CodeFolding;
  readonly onCursor: ((cursor: CursorLocation | null) => void) | undefined;
  readonly onEdited: () => void;
  readonly onUnmount: () => void;
}): ReactElement {
  const { tests, debug } = marks;
  const [initialText] = useState(readText);
  const cached = language === undefined ? path : `${path}#${language}`;
  const pendingLine = useRef<number | undefined>(line);
  const unmounted = useEffectEvent(onUnmount);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a layout cleanup runs before CodeView's, while its editor still holds the text
  useLayoutEffect(() => () => unmounted(), []);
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
        flush: opened.flush,
        version: () => opened.editor()?.getEditState()?.document.version,
        lineText: (index) => lineText(opened.editor(), index),
        colors: () => {
          const current = latestView.get();

          return editorSemanticColors({ mode: current.mode, theme: current.highlighter.theme });
        },
      }),
  );

  useMountEffect(() => () => semantic.dispose());

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the names are colored once the folder is trusted, with no edit to ask for it
  useLayoutEffect(() => {
    if (!languageOff) semantic.refresh(0);
  }, [languageOff, semantic]);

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

    pendingFocusRef.current = !focusEditorWithoutScroll(
      current,
      viewer.current,
      placeOn(line, place),
    );
  }, [active, line, opened, pendingFocusRef, place, viewer]);

  const [initialItems] = useState<readonly CodeViewItem<undefined>[]>(() => [
    {
      id: path,
      type: "file",
      edit: true,
      file: {
        name: path,
        contents: initialText,
        cacheKey: `${cached}@0`,
        ...(language !== undefined && { lang: language }),
      },
    },
  ]);

  const [editorOptions] = useState<
    Omit<EditorOptions<EditorType, undefined, undefined>, "onChange">
  >(() => ({
    ...fileEditorOptions(path, initialText),
    readOnly,
    onRevealHiddenLine: folding.revealed,
    onSelectionChange: (selections) => {
      const current = latestView.get();

      current.intellisense.onSelectionChange();
      current.onCursor?.(cursorFromSelections(selections, opened.editor()));
      review.caretMoved(selections);
    },
    onAttach: (editor) => {
      if (markersRef.current.length > 0) showMarkers(editor, markersRef.current);
      folding.attached(editor);
      if (editor.type === "file") {
        review.attached();
        tests?.attached();
        debug?.attached();
        if (pendingFocusRef.current) {
          pendingFocusRef.current = false;
          focusEditorWithoutScroll(editor, viewer.current, placeOn(latestView.get().line, place));
        }
        const cursor = cursorFromSelections(editor.getViewState().selections, editor);

        if (cursor !== null) latestView.get().onCursor?.(cursor);
      }
    },
  }));

  const [runCommand] = useState(() => createEditorCommands(getShellBridge().platform));
  const [tabKey] = useState(() => createTabKey(getShellBridge().platform));
  const mac = getShellBridge().platform === "darwin";

  const [postRenderHandler] = useState(() => ({
    onPostRender: (...[node, file, phase]: [HTMLElement, ThemedFile, PostRenderPhase]): void => {
      if (phase === "unmount") return;
      applyDiffScopes(node);
      semantic.attach(node);
      latestView.get().intellisense.attach(node);
      adoptSheet(node, editorWidgetSheet());
      paintEditorTheme(node, file);
      review.attach(node);
      marks.slots.attach(node);
      folding.attach(node);
      tests?.attach(node);
      debug?.attach(node);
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
        <>
          {tests !== null && <FailureNotes session={tests} line={annotation.lineNumber} />}
          {debug !== null && <BreakpointFields session={debug} line={annotation.lineNumber} />}
          <ReviewAnnotation session={review} line={annotation.lineNumber} />
        </>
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
      onFocus={(event) => {
        if (fromReviewUi(event)) pendingFocusRef.current = false;
        if (!event.currentTarget.contains(event.relatedTarget)) tabKey.entered();
      }}
      onPointerDownCapture={(event) => {
        folding.pointerDown(event.nativeEvent);
        tabKey.placed();
      }}
      onPointerMoveCapture={(event) => debug?.pointerMoved(event.nativeEvent)}
      onPointerOutCapture={(event) => {
        if (event.relatedTarget === null) debug?.pointerMoved(new Event("pointerleave"));
      }}
      onKeyDownCapture={(event) => {
        if (fromReviewUi(event)) return;
        intellisense.onKeyDown(event);

        if (event.isPropagationStopped()) return;
        if (tabKey.movesFocus(event)) {
          event.stopPropagation();

          return;
        }

        if (
          folding.keyDown(event.nativeEvent, mac) ||
          tabKey.switched(event) ||
          runCommand(event.nativeEvent, opened.editor())
        ) {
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
          tests?.edited(event.changes);
          debug?.edited(event.changes);
          semantic.edited(event.changes);
          folding.edited(event.changes);
          intellisense.onEditChange(event.changes);
          const editor = opened.editor();
          const cursor = cursorFromSelections(editor?.getViewState().selections, editor);

          if (cursor !== null) onCursor?.(cursor);
          onEdited();
        }}
        onItemEditComplete={(event, _item, next) => {
          if (!("file" in event)) return "reject";
          event.file.cacheKey = `${cached}@${String(next.version)}`;

          return "accept";
        }}
      />
      <IntellisensePopups {...intellisense.popupProps} />
      <FoldControls folding={folding} mac={mac} />
      {tests !== null && <GutterTests path={path} session={tests} />}
      {debug !== null && <GutterBreakpoints session={debug} />}
      <FileReviewBar session={review} path={path} inSource />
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
