import { resolveSearchShortcut } from "@nyte-ai/ui/diffs/edit";
import type { Editor, EditorSelection, Marker } from "@nyte-ai/ui/diffs/edit";
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";
import { create, props } from "@stylexjs/stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactElement, Ref, RefObject } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { diffStyles } from "../shared/diff.stylex.ts";
import { applyDiffScopes } from "../shared/diff-view.tsx";
import { useAppearance } from "../theme/appearance-store.ts";
import { browserBridge } from "../browser/browser-bridge.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { openExternal } from "../lib/open-external.ts";
import { openUrl } from "../browser/browser-kind.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { absolutePath, fileAddress } from "../workbench/paths.ts";
import { selectedLines } from "./editor-selection.ts";
import {
  CaretPosition,
  caretStore,
  FileCodeView,
  itemEditorOptions,
  viewerHandlers,
} from "./file-code-view.tsx";
import { FileBlame } from "./file-blame.tsx";
import { DocumentNotice } from "../editing/document-notice.tsx";
import { useDocumentSession } from "../editing/document-session.ts";
import type { DocumentSession, DocumentState } from "../editing/document-session.ts";
import { FileProblems } from "./file-problems.tsx";
import { fileActions } from "./file-store.ts";
import { followDiagnostics } from "../language/diagnostics.ts";
import type { DocumentDiagnostics } from "../language/diagnostics.ts";
import { useIntellisense } from "../language/intellisense.ts";
import { LanguageOffBar } from "../language/language-off.tsx";
import type { IntellisenseController } from "../language/intellisense.ts";
import { servedLanguage } from "../language/languages.ts";
import { IntellisensePopups } from "../language/popups.tsx";
import { fileEditor, latestValue, showMarkers } from "../editing/pierre-editor.ts";
import { workbenchKeyCommand } from "./editor-keys.ts";
import { LanguageBar } from "./language-bar.tsx";
import { holdDocument } from "./open-documents.ts";
import { createEditorCommands } from "../editing/editor-commands.ts";
import { useCodeFolding } from "../editing/code-folding.ts";
import type { CodeFolding } from "../editing/code-folding.ts";
import { FoldControls } from "../editing/fold-controls.tsx";
import { GutterSlots } from "../editing/gutter-slots.ts";
import { requestFoldingRanges } from "../language/folding-ranges.ts";
import { TAB_COLUMNS, visualColumn } from "../editing/indentation.ts";
import { lineText } from "../editing/line-text.ts";
import { createTabKey } from "../editing/tab-key.ts";
import {
  FileImage,
  FileMessage,
  FileVideo,
  RevealButton,
  viewerRoot,
  viewerStyles,
} from "./file-viewers.tsx";
import { FilePdf } from "./file-pdf.tsx";
import { fileUrl } from "../editing/file-url.ts";
import { mediaType, useFollowedFile } from "./file-reads.ts";
import { useCodeViewFind } from "../workbench/code-view-find.ts";
import { EditorFind } from "./editor-find.tsx";
import { MarkdownDocument } from "../editing/markdown-document.tsx";
import { opensAsMarkdown } from "../editing/markdown-parse.ts";
import { editorSettings, useEditorSetting } from "../lib/editor-settings.ts";
import { editorViewOptions } from "../editing/editor-view-options.ts";
import { opensUnwrapped } from "./long-line.ts";
import { workbenchReferenceOpener } from "./reference-opener.ts";
import type { FileTab } from "./file-store.ts";
import { useEditorSession } from "./use-editor-session.ts";
import { useFileLanguage } from "../editing/file-languages.ts";
import { lspLanguageId } from "../editing/code-languages.ts";
import { formatBytes } from "../lib/format-bytes.ts";
import { errorMessage } from "../../shared/error-message.ts";

export interface FileEditorHandle {
  save(): Promise<boolean>;
  discard(): Promise<void>;
}

type SaveState =
  | { readonly kind: "idle" | "saving" | "saved" }
  | { readonly kind: "error"; readonly message: string; readonly retry: () => void };

const IDLE: SaveState = { kind: "idle" };

interface FileEditorProps {
  readonly ref?: Ref<FileEditorHandle>;
  readonly connection: Connection;
  readonly viewKey: WorkbenchViewKey;
  readonly file: FileTab;
  readonly active: boolean;
  readonly visible: boolean;
  readonly onGoToLine: () => void;
}

const styles = create({
  code: {
    "--diffs-min-number-column-width": "initial",
    "--diffs-fg-number-override": "initial",
    overflow: "auto",
    flex: 1,
    height: "100%",
    minWidth: 0,
    minHeight: 0,
  },
  error: { color: role.contentSecondary },
  saveText: { flex: "0 1 auto" },
  position: {
    display: "inline-flex",
    alignItems: "center",
    flexShrink: 0,
    marginInlineStart: "auto",
    color: role.contentSecondary,
    fontVariantNumeric: "tabular-nums",
  },
});

type Opened =
  | { readonly kind: "loading" }
  | { readonly kind: "ready" }
  | { readonly kind: "failed"; readonly cause: unknown };

const UNREAD: DocumentState = { dirty: false, deleted: false, conflict: false, disk: "" };

export function WorkspaceFileEditor(input: FileEditorProps): ReactElement {
  const [attempt, setAttempt] = useState(0);

  return mediaType(input.file.path) === undefined ? (
    <TextFile key={attempt} {...input} onRetry={() => setAttempt((count) => count + 1)} />
  ) : (
    <OtherFile key={attempt} {...input} onRetry={() => setAttempt((count) => count + 1)} />
  );
}

function OpenFailure(input: {
  readonly active: boolean;
  readonly message: string;
  readonly onRetry: () => void;
}): ReactElement {
  return (
    <FileMessage active={input.active} alert title="The file could not be opened.">
      <span {...props(viewerStyles.messageDetail)}>{input.message}</span>
      <Button onClick={input.onRetry}>Retry</Button>
    </FileMessage>
  );
}

type OpenFileProps = FileEditorProps & { readonly onRetry: () => void };

function TextFile(input: OpenFileProps): ReactElement {
  const { connection, viewKey, active, file } = input;
  const viewer = useRef<CodeViewHandle<undefined, undefined>>(null);
  const [opened, setOpened] = useState<Opened>({ kind: "loading" });
  const [state, setState] = useState(UNREAD);

  const session = useDocumentSession({
    connection,
    ...fileAddress(file.path, viewKey),
    editor: () => viewer.current?.getEditor(file.path),
    onReady: () => setOpened({ kind: "ready" }),
    onError: (cause) => setOpened({ kind: "failed", cause }),
    onState: (next) => {
      setState(next);
      fileActions.setDirty(viewKey, file.path, next.dirty);
    },
    onMoved: (to) => {
      const { folder } = fileAddress(file.path, viewKey);

      fileActions.moved(viewKey, [{ from: file.path, to: absolutePath(to, folder) }]);
    },
    onRefused: (cause) =>
      toast.add({
        type: "error",
        title: `Couldn't send the change to ${file.displayPath}`,
        description: cause.message,
      }),
  });

  if (opened.kind === "loading") return <FileMessage active={active} title="Opening file…" />;

  if (opened.kind === "failed") {
    return opened.cause instanceof ServerError && opened.cause.code === "bad_request" ? (
      <OtherFile {...input} />
    ) : (
      <OpenFailure active={active} message={errorMessage(opened.cause)} onRetry={input.onRetry} />
    );
  }

  if (state.deleted && !state.dirty) return <MissingFile active={active} path={file.path} />;

  return <TextFileEditor {...input} document={session} state={state} viewer={viewer} />;
}

function MissingFile(input: { readonly active: boolean; readonly path: string }): ReactElement {
  return (
    <FileMessage active={input.active} title="This file isn't on disk.">
      <span {...props(viewerStyles.messageDetail)}>{input.path}</span>
    </FileMessage>
  );
}

function OtherFile(input: OpenFileProps): ReactElement {
  const file = useFollowedFile(input.connection, input.viewKey, input.file.path);

  if (file.kind === "loading") return <FileMessage active={input.active} title="Opening file…" />;

  if (file.kind === "failed") {
    return <OpenFailure active={input.active} message={file.message} onRetry={input.onRetry} />;
  }
  const document = file.document;
  const reveal = <RevealButton path={document.path} />;

  switch (document.kind) {
    case "image":
      return (
        <FileImage
          key={document.version}
          active={input.active}
          document={document}
          url={fileUrl(document.path, input.viewKey, document.version)}
        />
      );
    case "video":
      return (
        <FileVideo
          key={document.version}
          active={input.active}
          document={document}
          url={fileUrl(document.path, input.viewKey, document.version)}
        />
      );
    case "pdf":
      return (
        <FilePdf
          active={input.active}
          document={document}
          url={fileUrl(document.path, input.viewKey, document.version)}
        />
      );
    case "binary":
      return (
        <FileMessage active={input.active} title="This file can't be shown here.">
          <span>Binary · {formatBytes(document.size)}</span>
          {reveal}
        </FileMessage>
      );
    case "large":
      return (
        <FileMessage active={input.active} title="This file is too large to open here.">
          <span>
            {formatBytes(document.size)}. The editor opens text files up to{" "}
            {formatBytes(document.limit)}.
          </span>
          {reveal}
        </FileMessage>
      );
    case "missing":
      return <MissingFile active={input.active} path={document.path} />;
    default: {
      const exhaustive: never = document;

      return exhaustive;
    }
  }
}

function TextFileEditor({
  ref,
  connection,
  viewKey,
  file,
  active,
  visible,
  onGoToLine,
  document,
  state,
  viewer,
}: FileEditorProps & {
  readonly document: DocumentSession;
  readonly state: DocumentState;
  readonly viewer: RefObject<CodeViewHandle<undefined, undefined> | null>;
}): ReactElement {
  const { navigationRevision } = file;

  const [setViewer] = useState(
    () =>
      (handle: CodeViewHandle<undefined, undefined> | null): void => {
        viewer.current = handle;
      },
  );
  const root = useRef<HTMLDivElement>(null);
  const { find: search, renderSearchPanel } = useCodeViewFind();
  const mac = getShellBridge().platform === "darwin";

  const { caret, showCaret } = useCaret({ path: file.path, viewer });

  const editKey = `${viewKey}\n${file.id}`;

  const currentEditor = () => fileEditor(viewer.current, file.path);
  const [runCommand] = useState(() => createEditorCommands(getShellBridge().platform));
  const [tabKey] = useState(() => createTabKey(getShellBridge().platform));

  const [saving, setSaving] = useState<SaveState>(IDLE);

  const attempt = async (
    work: () => Promise<void>,
    done: SaveState = { kind: "saved" },
  ): Promise<boolean> => {
    setSaving({ kind: "saving" });
    fileActions.setSaving(viewKey, file.id, true);

    const outcome = await work().then(
      () => done,
      (cause: unknown): SaveState =>
        cause instanceof ServerError && cause.code === "conflict"
          ? IDLE
          : { kind: "error", message: errorMessage(cause), retry: () => void attempt(work, done) },
    );

    setSaving(outcome);
    fileActions.setSaving(viewKey, file.id, false);

    return outcome === done;
  };

  const save = (): Promise<boolean> => attempt(() => document.save(false));

  const discard = async (): Promise<void> => {
    await document.discard();
    setSaving(IDLE);
  };

  useImperativeHandle(ref, () => ({ save, discard }));

  useMountEffect(() => (file.external ? undefined : document.autoSave(save)));

  const documentView = opensAsMarkdown(file.path) && !file.showSource;
  const chosen = useFileLanguage(file.path)?.id;

  const address = fileAddress(file.path, viewKey);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the server serves the file as the language chosen for it, as Nyte Code tells it
  useEffect(() => {
    if (file.external || !connection.supports("language.assign")) return undefined;
    const stop = new AbortController();
    const { folder, path } = fileAddress(file.path, viewKey);

    void connection
      .call(
        "language.assign",
        { folder, path, ...(chosen !== undefined && { language: lspLanguageId(chosen) }) },
        { signal: stop.signal },
      )
      .catch(() => undefined);

    return () => stop.abort();
  }, [connection, viewKey, file.path, file.external, chosen]);
  const served = !file.external && servedLanguage(file.path) !== undefined;
  const folding = useFolding({ connection, address, served, document, editor: currentEditor });

  const { problems, markers } = useProblems({
    connection,
    address,
    followed: served,
    show: (found) => {
      showMarkers(session.attached.current, found);
      folding.showProblems(found);
    },
  });

  const goTo = (path: string, line: number, column: number): void =>
    fileActions.open(viewKey, {
      path: absolutePath(path, viewKey),
      target: { kind: "position", line, column },
    });

  const intellisense = useIntellisense({
    connection,
    ...address,
    editor: currentEditor,
    container: () => root.current,
    diagnostics: problems?.items ?? [],
    onNavigate: (target) => goTo(target.path, target.line, target.column),
    flushed: document.flush,
    keys: workbenchKeyCommand,
    active,
  });
  const language = documentView || file.external ? undefined : intellisense;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- hands the document to the outline and the palette while this editor holds the file
  useLayoutEffect(() => holdDocument(viewKey, file.path, document), [viewKey, file.path, document]);

  const handlers = useViewerHandlers(language, folding);

  const options = useCodeLook({ root, viewer, document });

  const viewOptions = {
    ...options,
    ...handlers,
    searchOptions: { ...options.searchOptions, renderSearchPanel },
  };

  const session = useEditorSession({
    viewKey,
    editKey,
    file,
    active,
    document,
    viewer,
    root,
    showCaret,
    markers,
    select: (selections, revision) => {
      showCaret(selections.at(-1), revision);
      language?.onSelectionChange();
    },
  });

  const saveText = saving.kind === "saving" ? "Saving…" : saving.kind === "saved" ? "Saved" : "";

  const errorText = saving.kind === "error" ? saving.message : "";

  return (
    <div
      ref={root}
      {...viewerRoot(active)}
      onAuxClick={language?.onAuxClick}
      onFocus={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) tabKey.entered();
      }}
      onPointerDownCapture={(event) => {
        folding.pointerDown(event.nativeEvent);
        tabKey.placed();
      }}
      onKeyDownCapture={
        documentView
          ? undefined
          : (event) => {
              language?.onKeyDown(event);

              if (event.isPropagationStopped()) return;
              if (tabKey.movesFocus(event)) {
                event.stopPropagation();

                return;
              }

              if (
                folding.keyDown(event.nativeEvent, mac) ||
                tabKey.switched(event) ||
                runCommand(event.nativeEvent, currentEditor())
              ) {
                event.preventDefault();
                event.stopPropagation();
              }
            }
      }
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          language?.popupProps.onCloseCompletion();
        }
      }}
      onKeyDown={(event) => {
        const shortcut = resolveSearchShortcut(event.nativeEvent, mac);

        if (!documentView && (shortcut === "find" || shortcut === "replace")) {
          const instance = viewer.current?.getInstance();

          if (instance === undefined) return;
          event.preventDefault();
          instance.openSearch({ scope: { itemId: file.path }, mode: shortcut });
        }
      }}
    >
      <DocumentNotice
        state={state}
        onKeepMine={() => void attempt(() => document.save(true))}
        onMerge={() => void attempt(document.mergeFile, IDLE)}
        onTakeFile={() => void attempt(document.discard, IDLE)}
      />
      {documentView ? (
        <MarkdownDocument
          buffer={document}
          path={file.path}
          label={file.displayPath}
          folder={viewKey}
          onOpenFile={(target) =>
            workbenchReferenceOpener(viewKey)({ kind: "file", file: target })?.()
          }
          onOpenUrl={(url) => {
            if (browserBridge() === undefined) openExternal(url);
            else openUrl(viewKey, url);
          }}
        />
      ) : (
        !file.external &&
        (problems?.off === undefined ? (
          <LanguageBar connection={connection} {...address} />
        ) : (
          <LanguageOffBar connection={connection} off={problems.off} />
        ))
      )}
      {!documentView && visible && (
        <FileCodeView
          onViewer={setViewer}
          path={file.path}
          name={file.displayPath}
          lang={chosen}
          editKey={editKey}
          text={document.text}
          className={props(diffStyles.patch, styles.code).className}
          createOptions={() =>
            itemEditorOptions({
              path: file.path,
              text: document.text,
              latest: session.callbacks,
              folding,
            })
          }
          options={viewOptions}
          onEdited={(editor, changes) => {
            if (session.attached.current !== editor) return;

            if (document.edited(changes)) setSaving(IDLE);
            language?.onEditChange(changes);
            folding.edited(changes);
          }}
          onEnded={(editor) => {
            if (session.release(editor)) language?.popupProps.onCloseCompletion();
          }}
          onUnmount={document.keep}
          onScroll={(top) => {
            language?.onScroll();
            session.scrolled(top);
          }}
        />
      )}
      {language !== undefined && active && <IntellisensePopups {...language.popupProps} />}
      {!documentView && <FoldControls folding={folding} mac={mac} />}
      <EditorFind
        search={search}
        onClose={() => {
          search?.close();
          currentEditor()?.focus();
        }}
      />
      <div
        {...props(
          text.xsRelaxed,
          visible && (!documentView || saveText !== "" || errorText !== "")
            ? viewerStyles.status
            : srOnly,
        )}
      >
        {language !== undefined && (
          <FileBlame
            connection={connection}
            viewKey={viewKey}
            file={file}
            version={state.disk}
            active={active}
            dirty={state.dirty}
            caret={caret}
          />
        )}
        <span role="status" {...props(truncate, viewerStyles.statusText, styles.saveText)}>
          {saveText}
        </span>
        <span
          role="alert"
          {...props(
            intent.danger,
            styles.error,
            truncate,
            viewerStyles.statusText,
            styles.saveText,
          )}
        >
          {errorText}
        </span>
        {saving.kind === "error" && <Button onClick={saving.retry}>Try Again</Button>}
        {!documentView && (
          <span {...props(styles.position)}>
            {problems !== undefined && (
              <FileProblems
                problems={problems}
                onGoTo={(problem) => goTo(file.path, problem.line, problem.column)}
              />
            )}
            <CaretPosition
              caret={caret}
              revision={navigationRevision}
              target={file.target}
              mac={mac}
              onGoToLine={onGoToLine}
            />
          </span>
        )}
      </div>
    </div>
  );
}

function useCaret(input: {
  readonly path: string;
  readonly viewer: RefObject<CodeViewHandle<undefined, undefined> | null>;
}) {
  const { path, viewer } = input;
  const [caret] = useState(caretStore);

  const showCaret = (selection: EditorSelection | undefined, revision: number): void => {
    if (selection === undefined) return;
    const focus = selection.direction === -1 ? selection.start : selection.end;
    const text = lineText(viewer.current?.getEditor(path), focus.line);

    caret.set({
      revision,
      line: focus.line + 1,
      column:
        text === undefined
          ? focus.character + 1
          : visualColumn(text, focus.character, TAB_COLUMNS) + 1,
      lines: selectedLines(selection),
    });
  };

  return { caret, showCaret };
}

function useCodeLook(input: {
  readonly root: RefObject<HTMLDivElement | null>;
  readonly viewer: RefObject<CodeViewHandle<undefined, undefined> | null>;
  readonly document: DocumentSession;
}) {
  const { root, viewer } = input;
  const [unwrapped] = useState(() => opensUnwrapped(input.document.text()));
  const appearance = useAppearance();
  const theme = appearance.dark ? ("dark" as const) : ("light" as const);
  const { codeFont, codeFontSize } = appearance;
  const lineNumbers = useEditorSetting(editorSettings.lineNumbers);
  const wordWrap = useEditorSetting(editorSettings.wordWrap);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- resolves the change colours once per appearance on the tab's root, which every viewer the tab mounts inherits
  useLayoutEffect(() => {
    if (root.current !== null) applyDiffScopes(root.current);
  }, [appearance, root]);

  const renderedFont = useRef({ codeFont, codeFontSize });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- re-renders the imperative viewer when the code font changes
  useLayoutEffect(() => {
    if (
      renderedFont.current.codeFont === codeFont &&
      renderedFont.current.codeFontSize === codeFontSize
    ) {
      return;
    }
    renderedFont.current = { codeFont, codeFontSize };
    viewer.current?.getInstance()?.render(true);
  }, [codeFont, codeFontSize, viewer]);

  return editorViewOptions({
    theme,
    lineNumbers,
    wordWrap: wordWrap && !unwrapped,
    codeFontSize,
  });
}

function useProblems(input: {
  readonly connection: Connection;
  readonly address: { readonly folder: string; readonly path: string };
  readonly followed: boolean;
  readonly show: (markers: Marker[]) => void;
}) {
  const [problems, setProblems] = useState<DocumentDiagnostics>();
  const held = useRef<Marker[]>([]);
  const show = useEffectEvent(input.show);

  useMountEffect(() => {
    if (!input.followed) return undefined;
    const stop = new AbortController();

    followDiagnostics(input.connection, input.address, stop.signal, (found, markers) => {
      held.current = markers;
      setProblems(found);
      show(markers);
    }).catch(() => undefined);

    return () => stop.abort();
  });

  return { problems, markers: () => held.current };
}

function useViewerHandlers(language: IntellisenseController | undefined, folding: CodeFolding) {
  const [latest] = useState(() => latestValue(language));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the latest language features for Pierre's callbacks, which keeps the viewer's options stable
  useLayoutEffect(() => latest.set(language));

  const [handlers] = useState(() => viewerHandlers(latest.get, folding));

  return handlers;
}

function useFolding(input: {
  readonly connection: Connection;
  readonly address: { readonly folder: string; readonly path: string };
  readonly served: boolean;
  readonly document: DocumentSession;
  readonly editor: () => Editor<"file"> | undefined;
}): CodeFolding {
  const { connection, address, served, document, editor } = input;
  const [slots] = useState(() => new GutterSlots());

  useMountEffect(() => () => slots.stop());

  return useCodeFolding(
    {
      fetch: (signal) =>
        served
          ? requestFoldingRanges({
              connection,
              ...address,
              flushed: document.flush,
              signal,
              lineText: (line) => lineText(editor(), line),
            })
          : Promise.resolve([]),
      editor,
    },
    slots,
  );
}
