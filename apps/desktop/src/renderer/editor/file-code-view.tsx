import type { PostRenderPhase, SupportedLanguages } from "@nyte-ai/ui/diffs";
import { EditStateManager } from "@nyte-ai/ui/diffs/edit";
import type {
  Editor,
  EditorChange,
  EditorOptions,
  EditorSelection,
  EditorType,
} from "@nyte-ai/ui/diffs/edit";
import { CodeView, EditProvider } from "@nyte-ai/ui/diffs/react";
import type { CodeViewHandle, CodeViewItem, CodeViewReactOptions } from "@nyte-ai/ui/diffs/react";
import { Button } from "@nyte-ai/ui/button";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { adoptSheet, createEditor, fileEditorOptions } from "../editing/pierre-editor.ts";
import type { CodeFolding } from "../editing/code-folding.ts";
import type { IntellisenseController } from "../language/intellisense.ts";
import {
  colorChanges,
  editorWidgetSheet,
  paintEditorTheme,
} from "../editing/editor-view-options.ts";
import type { ThemedFile } from "../editing/editor-view-options.ts";
import type { FileTab } from "./file-store.ts";
import { viewerStyles } from "./file-viewers.tsx";

export type ItemEditor = Editor;

export interface ItemEditorCallbacks {
  readonly select: (selections: readonly EditorSelection[]) => void;
  readonly attach: (editor: ItemEditor) => void;
}

export function FileCodeView(input: {
  readonly onViewer: (viewer: CodeViewHandle<undefined, undefined> | null) => void;
  readonly path: string;
  readonly name: string;
  /** The language chosen for the file, or undefined to go by its name. */
  readonly lang: SupportedLanguages | undefined;
  readonly editKey: string;
  readonly text: () => string;
  readonly className: string | undefined;
  readonly createOptions: () => Omit<EditorOptions<EditorType, undefined, undefined>, "onChange">;
  readonly options: CodeViewReactOptions<undefined, undefined>;
  readonly onEdited: (editor: ItemEditor, changes: readonly EditorChange[]) => void;
  readonly onEnded: (editor: ItemEditor) => void;
  /** The view is about to unmount, its editor still holding the text. */
  readonly onUnmount: () => void;
  readonly onScroll: (top: number) => void;
}): ReactElement {
  const [mount] = useState(() => crypto.randomUUID());
  const cached = input.lang === undefined ? mount : `${mount}#${input.lang}`;
  const item = (): CodeViewItem<undefined> => ({
    id: input.path,
    type: "file",
    edit: true,
    file: {
      name: input.name,
      contents: input.text(),
      cacheKey: cached,
      ...(input.lang !== undefined && { lang: input.lang }),
    },
  });
  const [initialItems] = useState(() => {
    if (EditStateManager.get("file", input.editKey)?.fileInfo?.lang !== input.lang) {
      EditStateManager.clear("file", input.editKey);
    }

    return [item()];
  });

  const [editorOptions] = useState(input.createOptions);
  const [editStateKey] = useState(() => () => input.editKey);
  const viewer = useRef<CodeViewHandle<undefined, undefined>>(null);
  const publish = input.onViewer;

  const unmounting = useEffectEvent(input.onUnmount);
  const showLanguage = useEffectEvent(() => {
    const shown = viewer.current?.getItem(input.path);

    if (shown?.type === "file" && shown.file.lang !== input.lang) {
      viewer.current?.updateItem({ ...item(), version: (shown.version ?? 0) + 1 });
    }
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Pierre starts a fresh document, with fresh undo history, for a file whose language changed; a new view would take back the kept one in the old language
  useLayoutEffect(() => showLanguage(), [input.lang]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a layout cleanup runs before CodeView's, while its editor still holds the text
  useLayoutEffect(() => () => unmounting(), []);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- hands the viewer to the tab's editor before its layout effects read it, and takes it back on unmount
  useLayoutEffect(() => {
    publish(viewer.current);

    return () => publish(null);
  }, [publish]);

  return (
    <EditProvider createEditor={createEditor}>
      <CodeView
        initialItems={initialItems}
        editorOptions={editorOptions}
        getEditStateKey={editStateKey}
        options={input.options}
        className={input.className}
        onScroll={input.onScroll}
        onItemEditChange={(event) => input.onEdited(event.editor, event.changes)}
        onItemEditComplete={(event, item, next) => {
          if (!("file" in event)) return "reject";
          input.onEnded(event.editor);
          event.file.cacheKey = `${cached}.${String(next.version)}`;

          return "accept";
        }}
        ref={viewer}
      />
    </EditProvider>
  );
}

/** The view's callbacks. `language` is undefined for a file no language server is asked about. */
export function viewerHandlers(
  language: () => Pick<IntellisenseController, "attach" | "tokenHandlers"> | undefined,
  folding: CodeFolding,
) {
  return {
    onPostRender: (...[node, file, phase]: [HTMLElement, ThemedFile, PostRenderPhase]): void => {
      colorChanges(node, file, phase);

      if (phase === "unmount") return;
      adoptSheet(node, editorWidgetSheet());
      paintEditorTheme(node, file);
      language()?.attach(node);
      folding.attach(node);
    },
    onSearchStateChange: folding.showSearch,
    onTokenEnter: (token, event) => language()?.tokenHandlers.onTokenEnter(token, event),
    onTokenLeave: (token) => language()?.tokenHandlers.onTokenLeave(token),
    onTokenClick: (token, event) => language()?.tokenHandlers.onTokenClick(token, event),
  } satisfies CodeViewReactOptions<undefined, undefined>;
}

export function itemEditorOptions(input: {
  readonly path: string;
  readonly text: () => string;
  readonly latest: () => ItemEditorCallbacks | undefined;
  readonly folding: CodeFolding;
}): Omit<EditorOptions<EditorType, undefined, undefined>, "onChange"> {
  return {
    ...fileEditorOptions(input.path, input.text()),
    onSelectionChange: (selections) => input.latest()?.select(selections),
    onRevealHiddenLine: input.folding.revealed,
    onAttach: (editor) => {
      input.latest()?.attach(editor);
      input.folding.attached(editor);
    },
  };
}

interface Caret {
  readonly revision: number;
  readonly line?: number;
  readonly column?: number;
  readonly lines?: { readonly start: number; readonly end: number };
}

export function caretStore() {
  let caret: Caret = { revision: -1 };
  const listeners = new Set<() => void>();

  return {
    get: (): Caret => caret,
    set: (next: Caret): void => {
      caret = next;

      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
}

type CaretStore = ReturnType<typeof caretStore>;

function shownCaret(caret: Caret, revision: number, target: FileTab["target"]) {
  const own = caret.revision === revision ? caret : undefined;

  return {
    line:
      own?.line ??
      (target?.kind === "lines"
        ? target.lines.start
        : target?.kind === "view"
          ? undefined
          : target?.line) ??
      1,
    column:
      own?.column ??
      (target?.kind === "lines" ? 1 : target?.kind === "view" ? undefined : target?.column) ??
      1,
    lines: own?.lines,
  };
}

export function CaretPosition(input: {
  readonly caret: CaretStore;
  readonly revision: number;
  readonly target: FileTab["target"];
  readonly mac: boolean;
  readonly onGoToLine: () => void;
}): ReactElement {
  const current = useSyncExternalStore(input.caret.subscribe, input.caret.get);
  const shown = shownCaret(current, input.revision, input.target);

  const position =
    shown.lines === undefined || shown.lines.start === shown.lines.end
      ? `Ln ${String(shown.line)}, Col ${String(shown.column)}`
      : `${String(shown.lines.end - shown.lines.start + 1)} lines selected`;

  return (
    <Button
      size="2xs"
      variant="ghost"
      title={`Go to Line (${input.mac ? "⌃G" : "Ctrl+G"})`}
      onClick={input.onGoToLine}
    >
      {position}
    </Button>
  );
}

export function BlameText(input: {
  readonly caret: CaretStore;
  readonly revision: number;
  readonly target: FileTab["target"];
  readonly describe: (line: number) => string;
}): ReactElement {
  const current = useSyncExternalStore(input.caret.subscribe, input.caret.get);
  const text = input.describe(shownCaret(current, input.revision, input.target).line);

  return (
    <span title={text} {...props(truncate, viewerStyles.statusText)}>
      {text}
    </span>
  );
}
