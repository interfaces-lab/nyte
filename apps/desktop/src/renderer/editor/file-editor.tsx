import { resolveSearchShortcut } from "@nyte-ai/ui/diffs/edit";
import type { EditorSelection, Marker } from "@nyte-ai/ui/diffs/edit";
import type { CodeViewHandle } from "@nyte-ai/ui/diffs/react";
import { create, props } from "@stylexjs/stylex";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, Ref, RefObject } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { diffStyles } from "../shared/diff.stylex.ts";
import { applyDiffScopes } from "../shared/diff-view.tsx";
import { useAppearance } from "../theme/appearance-store.ts";
import { browserBridge } from "../browser/browser-bridge.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { openExternal } from "../lib/open-external.ts";
import { openUrl } from "../workbench/commands.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { workspaceFile } from "../workbench/paths.ts";
import { selectedLines } from "./editor-selection.ts";
import { CompletionList } from "./completion-list.tsx";
import { DeclarationPopups } from "./declaration-popups.tsx";
import {
  CaretPosition,
  caretStore,
  FileCodeView,
  itemEditorOptions,
  latestValue,
  viewerHandlers,
} from "./file-code-view.tsx";
import type { ItemEditor } from "./file-code-view.tsx";
import { FileBlame } from "./file-blame.tsx";
import type { FileBuffer } from "./file-document.ts";
import { FileProblems } from "./file-problems.tsx";
import { fileActions } from "./file-store.ts";
import { languageApi } from "./language-api.ts";
import type { LanguageApi } from "./language-api.ts";
import { LanguageBar } from "./language-bar.tsx";
import { languageDocuments } from "./language-documents.ts";
import { caretPosition, editorRange, selectionRange, textChanges } from "./pierre-language.ts";
import { createEditorCommands } from "./editor-commands.ts";
import { useCompletion } from "./use-completion.ts";
import { useDeclarations } from "./use-declarations.ts";
import { useDiagnostics } from "./use-diagnostics.ts";
import { editorTexts } from "./editor-texts.ts";
import { TAB_COLUMNS, visualColumn } from "./indentation.ts";
import { lineText } from "./line-text.ts";
import {
  FileImage,
  FileMessage,
  FileVideo,
  formatBytes,
  RevealButton,
  viewerRoot,
  viewerStyles,
} from "./file-viewers.tsx";
import { FilePdf } from "./file-pdf.tsx";
import { fileUrl, readTextFile, useFollowedFile, writeTextFile } from "./file-reads.ts";
import type { FileDocument } from "./file-reads.ts";
import { useCodeViewFind } from "./code-view-find.ts";
import { EditorFind } from "./editor-find.tsx";
import { MarkdownDocument } from "./markdown-document.tsx";
import { opensAsMarkdown } from "./markdown-parse.ts";
import { editorSettings, useEditorSetting } from "./editor-settings.ts";
import { editorViewOptions } from "./editor-view-options.ts";
import { opensUnwrapped } from "./long-line.ts";
import { workbenchReferenceOpener } from "./reference-opener.ts";
import type { FileTab } from "./file-store.ts";
import { useEditorSession } from "./use-editor-session.ts";
import { useFileBuffer } from "./use-file-buffer.ts";

type TextDocument = Extract<FileDocument, { readonly kind: "text" }>;

export interface FileEditorHandle {
  save(): Promise<void>;
  discard(): Promise<void>;
}

interface FileEditorProps {
  readonly ref?: Ref<FileEditorHandle>;
  readonly connection: Connection;
  readonly viewKey: WorkbenchViewKey;
  readonly file: FileTab;
  readonly active: boolean;
  /** Whether the tab is the Editor's shown one, so its editor is mounted; hidden tabs keep only their document. */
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
    flexShrink: 0,
    marginInlineStart: "auto",
    color: role.contentSecondary,
    fontVariantNumeric: "tabular-nums",
  },
});

/** One file tab's editor: the file as `files.follow` reads it, and the text editor once it is text. */
export function WorkspaceFileEditor(input: FileEditorProps): ReactElement {
  const { file, retry } = useFollowedFile(input.connection, input.viewKey, input.file.path);
  const retryButton = <Button onClick={retry}>Retry</Button>;

  if (file.kind === "loading") return <FileMessage active={input.active} title="Opening file…" />;

  if (file.kind === "failed") {
    return (
      <FileMessage active={input.active} alert title="The file could not be opened.">
        <span {...props(viewerStyles.messageDetail)}>{file.message}</span>
        {retryButton}
      </FileMessage>
    );
  }
  const document = file.document;
  const reveal = <RevealButton path={document.path} />;

  switch (document.kind) {
    case "text":
      return <TextFileEditor {...input} document={document} />;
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
      return (
        <FileMessage active={input.active} title="This file isn't on disk.">
          <span {...props(viewerStyles.messageDetail)}>{document.path}</span>
        </FileMessage>
      );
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
}: FileEditorProps & { readonly document: TextDocument }): ReactElement {
  const { navigationRevision } = file;
  const viewer = useRef<CodeViewHandle<undefined, undefined>>(null);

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

  const currentEditor = () => viewer.current?.getEditor(file.path);
  const [runCommand] = useState(() => createEditorCommands(getShellBridge().platform));

  const { buffer, snapshot, commands } = useFileBuffer({
    ref,
    viewKey,
    file,
    document,
    write: (save) => writeTextFile(connection, viewKey, save),
    reload: async () => {
      const read = await readTextFile(connection, viewKey, file.path);

      if (read.kind !== "text") throw new Error("The file can no longer be read as text.");

      return read;
    },
  });

  const documentView = opensAsMarkdown(file.path) && !file.showSource;

  const project =
    workspaceFile(file.path, [viewKey]) === undefined
      ? undefined
      : { api: languageApi(connection, viewKey), path: viewKey, connection };

  useLanguageDocument({ connection, viewKey, file, buffer, project });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- hands the buffer to the outline and the palette while this editor holds the file
  useLayoutEffect(
    () => editorTexts.attach(viewKey, file.path, buffer),
    [viewKey, file.path, buffer],
  );

  const { declarations, completion, diagnostics } = useLanguageFeatures({
    viewKey,
    file,
    buffer,
    project,
    mac,
    root,
    editor: currentEditor,
    show: (markers) => session.attached.current?.editor.setMarkers(markers),
  });

  const handlers = useViewerHandlers({ pointer: declarations.pointer });

  const { theme, options } = useCodeLook({ root, viewer, contents: document.contents });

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
    buffer,
    viewer,
    root,
    showCaret,
    markers: diagnostics.markers,
    select: (selections, revision) => {
      showCaret(selections.at(-1), revision);
      completion.moved();
    },
  });

  const saveText =
    snapshot.status.kind === "saving" ? "Saving…" : snapshot.status.kind === "saved" ? "Saved" : "";

  const errorText =
    snapshot.status.kind === "conflict"
      ? "This file changed on disk. Your draft is preserved. Discard changes to reload the disk version."
      : snapshot.status.kind === "error"
        ? snapshot.status.message
        : "";

  return (
    <div
      ref={root}
      {...viewerRoot(active)}
      onAuxClick={documentView ? undefined : declarations.onAuxClick}
      onKeyDownCapture={
        documentView
          ? undefined
          : (event) => {
              completion.keyDown(event);

              if (!event.isPropagationStopped() && runCommand(event.nativeEvent, currentEditor())) {
                event.preventDefault();
                event.stopPropagation();
              }
            }
      }
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) completion.close();
      }}
      onKeyDown={(event) => {
        if (!documentView && declarations.onKeyDown(event)) return;
        const shortcut = resolveSearchShortcut(event.nativeEvent, mac);

        if (!documentView && (shortcut === "find" || shortcut === "replace")) {
          const instance = viewer.current?.getInstance();

          if (instance === undefined) return;
          event.preventDefault();
          instance.openSearch({ scope: { itemId: file.path }, mode: shortcut });
        }
      }}
    >
      {documentView ? (
        <MarkdownDocument
          buffer={buffer}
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
        <LanguageBar path={file.path} api={project?.api} />
      )}
      {!documentView && visible && (
        <FileCodeView
          onViewer={setViewer}
          path={file.path}
          name={file.displayPath}
          editKey={editKey}
          buffer={buffer}
          className={props(diffStyles.patch, styles.code).className}
          createOptions={() =>
            itemEditorOptions({
              path: file.path,
              text: () => buffer.text(),
              latest: session.callbacks,
            })
          }
          options={viewOptions}
          onEdited={(editor, changes) => {
            const held = session.attached.current;

            if (held === undefined || held.editor !== editor) return;

            if (!buffer.edited(held.source, changes) || project === undefined) {
              completion.close();

              return;
            }
            completion.edited(changes);
          }}
          onEnded={(editor, contents) => {
            const held = session.release(editor);

            if (held === undefined) return;
            completion.close();
            buffer.detach(held.source, contents);
          }}
          onScroll={(top) => {
            declarations.dismissHover();
            completion.scrolled();
            session.scrolled(top);
          }}
        />
      )}
      {!documentView && (
        <DeclarationPopups
          popup={declarations.popup}
          api={declarations.api}
          theme={theme}
          mac={mac}
          onPick={declarations.land}
          onPeek={declarations.peekAt}
          onClose={declarations.close}
          onHover={declarations.hoverPopup}
          onRename={declarations.rename}
          onAction={declarations.action}
          folder={project}
          files={{ connection, view: viewKey }}
        />
      )}
      {!documentView && active && completion.popup !== undefined && (
        <CompletionList
          popup={completion.popup}
          detail={completion.detail}
          onPick={completion.pick}
          onClose={completion.close}
        />
      )}
      <EditorFind
        search={search}
        onClose={() => {
          search?.close();
          currentEditor()?.focus();
        }}
      />
      <div
        {...props(
          visible && (!documentView || saveText !== "" || errorText !== "")
            ? viewerStyles.status
            : srOnly,
        )}
      >
        {project !== undefined && !documentView && (
          <FileBlame
            connection={connection}
            viewKey={viewKey}
            file={file}
            version={snapshot.version}
            active={active}
            dirty={snapshot.dirty}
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
        {snapshot.status.kind === "error" && (
          <Button onClick={() => void commands.save()}>Retry Save</Button>
        )}
        {!documentView && (
          <span {...props(styles.position)}>
            {diagnostics.followed && (
              <FileProblems
                problems={diagnostics.problems}
                onGoTo={(problem) =>
                  fileActions.open(viewKey, {
                    path: file.path,
                    target: {
                      kind: "position",
                      line: problem.range.start.line + 1,
                      column: problem.range.start.utf16Column + 1,
                    },
                  })
                }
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
  readonly contents: string;
}) {
  const { root, viewer } = input;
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

  return {
    theme,
    options: editorViewOptions({
      theme,
      lineNumbers,
      wordWrap: wordWrap && !opensUnwrapped(input.contents),
      codeFontSize,
    }),
  };
}

function useLanguageDocument(input: {
  readonly connection: Connection;
  readonly viewKey: WorkbenchViewKey;
  readonly file: FileTab;
  readonly buffer: FileBuffer;
  readonly project: { readonly path: string } | undefined;
}): void {
  const { connection, viewKey, buffer } = input;
  const path = input.file.path;
  const served = input.project !== undefined;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- follows the buffer's edits into the server's document for its language server
  useLayoutEffect(() => {
    if (!served) return undefined;
    let revision = buffer.getSnapshot().revision;
    const text = (): string => buffer.text();

    if (buffer.getSnapshot().dirty) {
      languageDocuments.edited(connection, viewKey, path, text, undefined);
    } else {
      languageDocuments.opened(connection, viewKey, path);
    }

    return buffer.subscribe(() => {
      const now = buffer.getSnapshot();

      if (!now.dirty) {
        revision = now.revision;
        languageDocuments.settled(viewKey, path);

        return;
      }

      if (now.revision === revision) return;
      const changes = now.revision === revision + 1 ? now.changes : undefined;

      revision = now.revision;
      languageDocuments.edited(
        connection,
        viewKey,
        path,
        text,
        changes === undefined ? undefined : textChanges(changes),
      );
    });
  }, [buffer, connection, viewKey, path, served]);
}

function useLanguageFeatures(input: {
  readonly viewKey: WorkbenchViewKey;
  readonly file: FileTab;
  readonly buffer: FileBuffer;
  readonly project:
    | { readonly api: LanguageApi; readonly path: string; readonly connection: Connection }
    | undefined;
  readonly mac: boolean;
  readonly root: RefObject<HTMLDivElement | null>;
  readonly editor: () => ItemEditor | undefined;
  readonly show: (markers: Marker[]) => void;
}) {
  const { viewKey, file, project, editor } = input;

  const declarations = useDeclarations({
    viewKey,
    path: file.path,
    buffer: input.buffer,
    workspace: project,
    mac: input.mac,
    readOnly: false,
    caret: () => caretPosition(editor()?.getViewState().selections?.at(-1)),
    selection: () => selectionRange(editor()?.getViewState().selections?.at(-1)),
    rangeRect: (range) => editor()?.getRangeRect(editorRange(range)),
    fallbackRect: () => input.root.current?.getBoundingClientRect() ?? new DOMRect(),
    diagnosed: (position) => diagnostics.diagnosed(position),
    nearestProblem: (position) => diagnostics.nearest(position),
    focus: () => editor()?.focus(),
  });

  const completion = useCompletion({
    path: file.path,
    workspace: project,
    readOnly: false,
    editor,
  });

  const diagnostics = useDiagnostics({
    path: file.path,
    api: project?.api,
    mac: input.mac,
    readOnly: false,
    show: input.show,
    onQuickFix: declarations.showFixes,
  });

  return { declarations, completion, diagnostics };
}

type ViewerLatest = ReturnType<Parameters<typeof viewerHandlers>[0]>;

function useViewerHandlers(input: ViewerLatest) {
  const [latest] = useState(() => latestValue({ pointer: input.pointer }));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- latest pointer for Pierre's token callbacks, which keeps the viewer's options stable
  useLayoutEffect(() => {
    latest.set({ pointer: input.pointer });
  });

  const [handlers] = useState(() => viewerHandlers(latest.get));

  return handlers;
}
