import { props } from "@stylexjs/stylex";
import type { EditorEvents } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import type { Transaction } from "@tiptap/pm/state";
import { EditorContent } from "@tiptap/react";
import { useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, Ref } from "react";
import { recordKeystrokeSample } from "../lib/perf.ts";
import { clipboardReferenceFromPaste } from "../references/message-references.ts";
import type { MentionFile, MessageReference } from "../references/message-references.ts";
import {
  clearComposerHistory,
  COMPOSER_RESTORE,
  composerCompletion,
  composerReferences,
  composerSubmission,
  insertComposerReference,
  pasteComposerText,
  readComposerDocument,
  refreshComposerReferences,
  replaceComposerText,
  restoreComposerDocument,
  sameComposerDocument,
} from "./composer-document.ts";
import type {
  ComposerCompletion,
  ComposerDocumentState,
  ComposerSubmission,
} from "./composer-document.ts";
import { transferredFiles } from "./composer-file-drop.ts";
import type { ComposerFile } from "./composer-file-drop.ts";
import { IME_KEY_CODE } from "./composer-keys.ts";
import {
  createComposerEditor,
  EditorViewLifetime,
  focusComposer,
  useComposerLinkHandlers,
} from "./composer-surface.tsx";
import { composerStyles } from "./composer.stylex.ts";

export interface ComposerEditorHandle {
  readElement(): HTMLElement | null;
  focus(options?: FocusOptions): void;
  read(): ComposerSubmission;
  readDocument(): ComposerDocumentState;
  replaceText(start: number, end: number, text: string): void;
  insertReference(reference: MessageReference, start?: number, end?: number): void;
  dropReferences(references: readonly MessageReference[], clientX: number, clientY: number): void;
  attachFiles(files: readonly ComposerFile[], signal?: AbortSignal): Promise<void>;
}

export interface ComposerComboboxState {
  readonly expanded: boolean;
  readonly popupId: string | undefined;
  readonly activeOption: string | undefined;
}

export interface ComposerEditorProps {
  readonly ref: Ref<ComposerEditorHandle>;
  readonly inputRef?: (handle: ComposerEditorHandle | null) => void;
  readonly className?: string;
  readonly label: string;
  readonly document: ComposerDocumentState;
  readonly onDocumentChange: (
    document: ComposerDocumentState,
    completion: ComposerCompletion | undefined,
  ) => void;
  readonly onReferencesChange: (references: readonly MessageReference[]) => void;
  readonly files: readonly MentionFile[];
  readonly disabled: boolean;
  readonly placeholder: string;
  readonly combobox?: ComposerComboboxState;
  readonly onKeyDown: (event: KeyboardEvent) => void;
  readonly onFilesSelected?: (
    files: readonly ComposerFile[],
    signal?: AbortSignal,
  ) => Promise<string | undefined>;
}

export function measureKeystrokePaint(pending: { current: boolean }): void {
  if (pending.current || typeof requestAnimationFrame !== "function") return;
  pending.current = true;
  const startedAt = performance.now();

  requestAnimationFrame(() => {
    pending.current = false;
    recordKeystrokeSample(performance.now() - startedAt);
  });
}

function ComposerEditorFallback({
  className,
  label,
  document: externalDocument,
  disabled,
  placeholder,
  combobox,
}: Pick<
  ComposerEditorProps,
  "className" | "label" | "document" | "disabled" | "placeholder" | "combobox"
>): ReactElement {
  return (
    <div {...props(composerStyles.editorHost)}>
      <div
        className={className}
        tabIndex={0}
        role={combobox === undefined ? "textbox" : "combobox"}
        aria-label={label}
        aria-multiline="true"
        aria-autocomplete={combobox === undefined ? undefined : "list"}
        aria-expanded={combobox?.expanded}
        aria-controls={combobox?.popupId}
        aria-activedescendant={combobox?.activeOption}
        aria-disabled={disabled}
        data-placeholder={placeholder}
        data-empty={String(externalDocument.text.length === 0)}
        data-testid="composer-input"
      >
        <p {...props(composerStyles.editorParagraph)}>{externalDocument.text}</p>
      </div>
    </div>
  );
}

export function ComposerEditor(editorProps: ComposerEditorProps): ReactElement {
  if (globalThis.document === undefined) {
    return <ComposerEditorFallback {...editorProps} />;
  }

  return <BrowserComposerEditor {...editorProps} />;
}

function BrowserComposerEditor({
  ref,
  inputRef,
  className,
  label,
  document: externalDocument,
  onDocumentChange,
  onReferencesChange,
  files,
  disabled,
  placeholder,
  combobox,
  onKeyDown,
  onFilesSelected,
}: ComposerEditorProps): ReactElement {
  const [catalog] = useState(() => new Map<string, MentionFile>());
  const [editor] = useState(() => createComposerEditor(catalog));
  const reported = useRef<ComposerDocumentState | undefined>(undefined);
  const observed = useRef<ComposerDocumentState | undefined>(undefined);
  const lastReferences = useRef<readonly MessageReference[]>([]);
  const onFilesSelectedRef = useRef(onFilesSelected);
  const rafPendingRef = useRef(false);
  const keyDown = useEffectEvent(onKeyDown);
  const linkHandlers = useComposerLinkHandlers();

  const [handle] = useState((): ComposerEditorHandle => {
    const edit = (change: (tr: Transaction) => Transaction): void => {
      focusComposer(editor, { preventScroll: true });
      editor.view.dispatch(closeHistory(change(editor.state.tr)).scrollIntoView());
    };

    return {
      readElement: () => (editor.isDestroyed ? null : editor.view.dom),
      focus: (options) => focusComposer(editor, options),
      read: () => composerSubmission(editor.state.doc),
      readDocument: () => readComposerDocument(editor.state),
      replaceText: (start, end, text) => edit((tr) => replaceComposerText(tr, start, end, text)),
      insertReference: (reference, start, end) =>
        edit((tr) => insertComposerReference(tr, reference, start, end)),
      dropReferences: (references, clientX, clientY) =>
        edit((tr) => {
          const { view } = editor;
          const caret =
            typeof view.dom.ownerDocument.caretPositionFromPoint === "function"
              ? view.dom.ownerDocument.caretPositionFromPoint(clientX, clientY)
              : null;

          if (
            caret !== null &&
            caret.offsetNode instanceof Text &&
            caret.offsetNode.parentElement?.isContentEditable === true &&
            view.dom.contains(caret.offsetNode)
          ) {
            tr.setSelection(
              TextSelection.create(tr.doc, view.posAtDOM(caret.offsetNode, caret.offset)),
            );
          }

          for (const reference of references) insertComposerReference(tr, reference);

          return tr;
        }),
      async attachFiles(selectedFiles, signal) {
        signal?.throwIfAborted();
        const pending = onFilesSelectedRef.current?.(selectedFiles, signal);

        if (pending === undefined) {
          throw new Error(
            "The composer cannot accept images right now. Finish the question, then try again.",
          );
        }

        const error = await pending;
        signal?.throwIfAborted();

        if (error !== undefined) throw new Error(error);
      },
    };
  });

  useImperativeHandle(ref, () => handle, [handle]);
  useImperativeHandle(inputRef, () => handle, [handle]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- pushes editable state, aria attributes and handlers into Tiptap before paint
  useLayoutEffect(() => {
    onFilesSelectedRef.current = onFilesSelected;
    editor.setOptions({
      editable: !disabled,
      editorProps: {
        attributes: (state) =>
          Object.fromEntries(
            Object.entries({
              class: className,
              role: combobox === undefined ? "textbox" : "combobox",
              "aria-label": label,
              "aria-multiline": "true",
              "aria-autocomplete": combobox === undefined ? undefined : "list",
              "aria-expanded": combobox === undefined ? undefined : String(combobox.expanded),
              "aria-controls": combobox?.popupId,
              "aria-activedescendant": combobox?.activeOption,
              "aria-disabled": String(disabled),
              "data-placeholder": placeholder,
              "data-empty": String(state.doc.child(0).childCount === 0),
              "data-testid": "composer-input",
            }).filter((entry): entry is [string, string] => entry[1] !== undefined),
          ),
        handleDOMEvents: {
          keydown: (_view, event) => {
            measureKeystrokePaint(rafPendingRef);

            return event.key === "Enter" && event.keyCode === IME_KEY_CODE;
          },
        },
        handleKeyDown: (view, event) => {
          if (event.isComposing || view.composing) return false;
          keyDown(event);

          return event.defaultPrevented;
        },
        handlePaste: (view, event) => {
          const pasted = event.clipboardData === null ? [] : transferredFiles(event.clipboardData);

          if (pasted.length > 0 && onFilesSelected !== undefined) {
            void onFilesSelected(pasted);

            return true;
          }

          const text = event.clipboardData?.getData("text/plain") ?? "";
          const clipboard = clipboardReferenceFromPaste(text);

          view.dispatch(
            (clipboard === undefined
              ? pasteComposerText(view.state.tr, text)
              : closeHistory(insertComposerReference(view.state.tr, clipboard))
            ).scrollIntoView(),
          );

          return true;
        },
      },
    });
  }, [className, combobox, disabled, editor, label, onFilesSelected, placeholder]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Tiptap transaction subscription with the current callbacks
  useLayoutEffect(() => {
    const report = (external: boolean): void => {
      const { state } = editor;
      const next = readComposerDocument(state);
      observed.current = next;

      if (editor.view.composing) return;
      const references = composerReferences(state.doc);
      const previousReferences = lastReferences.current;

      if (
        references.length !== previousReferences.length ||
        references.some((reference, index) => reference !== previousReferences[index])
      ) {
        lastReferences.current = references;
        onReferencesChange(references);
      }

      if (reported.current !== undefined && sameComposerDocument(reported.current, next)) return;
      reported.current = next;
      onDocumentChange(next, external ? undefined : composerCompletion(state));
    };

    const onTransaction = ({ transaction }: EditorEvents["transaction"]): void =>
      report(transaction.getMeta(COMPOSER_RESTORE) === true);

    const onCompositionEnd = (): void => report(false);
    const root = editor.view.dom;
    editor.on("transaction", onTransaction);
    root.addEventListener("compositionend", onCompositionEnd);

    return () => {
      editor.off("transaction", onTransaction);
      root.removeEventListener("compositionend", onCompositionEnd);
    };
  }, [editor, onDocumentChange, onReferencesChange]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- refreshes reference chips in Tiptap before paint
  useLayoutEffect(() => {
    catalog.clear();

    for (const file of files) catalog.set(file.url, file);
    const tr = refreshComposerReferences(editor.state.tr, catalog);

    if (tr.docChanged) editor.view.dispatch(tr);
  }, [catalog, editor, files]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- writes an outside draft into Tiptap before paint
  useLayoutEffect(() => {
    if (
      observed.current !== undefined &&
      sameComposerDocument(observed.current, externalDocument)
    ) {
      return;
    }
    const { view } = editor;
    const tr = restoreComposerDocument(editor.state.tr, externalDocument);
    view.dispatch(view.hasFocus() ? tr.scrollIntoView() : tr);
    view.updateState(clearComposerHistory(view.state));
  }, [editor, externalDocument]);

  return (
    <>
      <EditorViewLifetime editor={editor} />
      <EditorContent editor={editor} {...props(composerStyles.editorHost)} {...linkHandlers} />
    </>
  );
}
