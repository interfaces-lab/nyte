import { resolveSearchShortcut } from "@nyte-ai/ui/diffs/edit";
import type { EditorSelection } from "@nyte-ai/ui/diffs/edit";
import type { CodeViewSearch } from "@nyte-ai/ui/diffs";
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
import { applyDiffScopes, useAppearance } from "../shared/diff-view.tsx";
import { getShellBridge } from "../lib/shell-bridge.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { selectedLines } from "./editor-selection.ts";
import { CaretPosition, caretStore, FileCodeView, itemEditorOptions } from "./file-code-view.tsx";
import { TAB_COLUMNS, visualColumn } from "./indentation.ts";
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
import { EditorFind } from "./editor-find.tsx";
import { MarkdownDocument } from "./markdown-document.tsx";
import { opensAsMarkdown } from "./markdown-parse.ts";
import { editorViewOptions } from "./editor-view-options.ts";
import { opensUnwrapped } from "./long-line.ts";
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
}

export const styles = create({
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

export function TextFileEditor({
  ref,
  connection,
  viewKey,
  file,
  active,
  visible,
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
  const [search, setSearch] = useState<CodeViewSearch>();
  const mac = getShellBridge().platform === "darwin";

  const { caret, showCaret } = useCaret({ path: file.path, viewer });

  const editKey = `${viewKey}\n${file.id}`;

  const currentEditor = () => viewer.current?.getEditor(file.path);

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

  const options = useCodeLook({ root, contents: document.contents });

  const session = useEditorSession({
    viewKey,
    editKey,
    file,
    active,
    buffer,
    viewer,
    root,
    showCaret,
    select: (selections, revision) => showCaret(selections.at(-1), revision),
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
      onKeyDown={(event) => {
        const shortcut = resolveSearchShortcut(event.nativeEvent, mac);

        if (!documentView && (shortcut === "find" || shortcut === "replace")) {
          const next = viewer.current
            ?.getInstance()
            ?.openHeadlessSearch({ scope: { itemId: file.path }, mode: shortcut });

          if (next === undefined) return;
          event.preventDefault();
          setSearch(next);
        }
      }}
    >
      {documentView ? (
        <MarkdownDocument
          buffer={buffer}
          path={file.path}
          label={file.displayPath}
          viewKey={viewKey}
        />
      ) : (
        visible && (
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
            options={options}
            onEdited={(editor, changes) => {
              const held = session.attached.current;

              if (held === undefined || held.editor !== editor) return;
              buffer.edited(held.source, changes);
            }}
            onEnded={(editor, contents) => {
              const held = session.release(editor);

              if (held === undefined) return;
              buffer.detach(held.source, contents);
            }}
            onScroll={session.scrolled}
          />
        )
      )}
      <EditorFind
        search={search}
        onClose={() => {
          search?.close();
          setSearch(undefined);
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
            <CaretPosition caret={caret} revision={navigationRevision} target={file.target} />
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
    const lineText = viewer.current?.getEditor(path)?.getLineText(focus.line);

    caret.set({
      revision,
      line: focus.line + 1,
      column:
        lineText === undefined
          ? focus.character + 1
          : visualColumn(lineText, focus.character, TAB_COLUMNS) + 1,
      lines: selectedLines(selection),
    });
  };

  return { caret, showCaret };
}

function useCodeLook(input: {
  readonly root: RefObject<HTMLDivElement | null>;
  readonly contents: string;
}) {
  const { root } = input;
  const dark = useAppearance();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- resolves the change colours once per appearance on the tab's root, which every viewer the tab mounts inherits
  useLayoutEffect(() => {
    if (root.current !== null) applyDiffScopes(root.current);
  }, [dark, root]);

  return editorViewOptions({
    lineNumbers: true,
    wordWrap: !opensUnwrapped(input.contents),
  });
}
