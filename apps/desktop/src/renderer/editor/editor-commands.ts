import type { Editor, EditorSelection, TextDocument, TextEdit } from "@nyte-ai/ui/diffs/edit";
import {
  addCaretPerSelectedLine,
  cloneCarets,
  deleteLines,
  joinLines,
  selectAllOccurrences,
  selectNextOccurrence,
  startNewLineBefore,
  toggleCase,
} from "./line-commands.ts";
import type { CommandEdit } from "./line-commands.ts";

type Run = (editor: CommandEditor, document: TextDocument, selections: EditorSelection[]) => void;

const DOUBLE_TAP_MS = 350;

/** What the commands use of Pierre's editor. */
export interface CommandEditor {
  getEditState(): { readonly document: TextDocument } | undefined;
  getViewState(): { readonly selections?: EditorSelection[] };
  applyEdits(edits: TextEdit[]): void;
  setSelections: Editor["setSelections"];
}

/**
 * Builds the keydown handler for Nyte's own editing commands. The editor's host calls it before
 * Pierre sees the key, and it returns true when it ran a command. Each command reads the document
 * and selections, makes its edits as one undo step with `applyEdits`, then puts the selections it
 * computed in place. A key matches by its character or by its physical code, as Pierre's keymap
 * does.
 *
 * The keys follow VS Code where Pierre's keymap leaves them out or binds them differently. Off the
 * Mac, ⌘ is Ctrl.
 * - ⌘D adds the next occurrence, as whole words when it starts from a bare caret.
 * - ⌘F2 selects every occurrence, since ⇧⌘L adds the selection to chat.
 * - ⇧⌘K deletes the line, and ⇧⌘Enter inserts a line above.
 * - ⇧⌥I puts a caret at the end of each selected line.
 * - ⌥⌘↑ and ⌥⌘↓ add a caret above or below, except on Linux.
 * - ⇧⌘U toggles case, as in GoLand.
 * - ⌃J joins lines on the Mac. Elsewhere it is ⌃⇧J, as in GoLand, because ⌃J opens the side chat.
 * - Tapping ⌥ twice and holding it adds a caret with ↑ or ↓, as in GoLand.
 */
export function createEditorCommands(
  platform: string,
): (event: KeyboardEvent, editor: CommandEditor | undefined) => boolean {
  const mac = platform === "darwin";
  const primary = mac ? "meta" : "ctrl";
  let altTapAt: number | undefined;
  let cloning = false;
  let chain: { readonly key: string; readonly wholeWord: boolean } | undefined;

  const occurrences =
    (step: typeof selectNextOccurrence): Run =>
    (editor, document, selections) => {
      const wholeWord = chain?.key === JSON.stringify(selections) && chain.wholeWord;
      const next = step(document, selections, wholeWord);

      if (next === undefined) return;
      show(editor, next.selections);
      chain = {
        key: JSON.stringify(editor.getViewState().selections ?? []),
        wholeWord: next.wholeWord,
      };
    };

  const clone =
    (direction: -1 | 1): Run =>
    (editor, document, selections) => {
      const next = cloneCarets(document, selections, direction);

      if (next !== undefined) show(editor, next);
    };

  const bindings = new Map<string, Run>([
    [`${primary}+d`, occurrences(selectNextOccurrence)],
    [`${primary}+F2`, occurrences(selectAllOccurrences)],
    [
      `${primary}+shift+k`,
      (editor, document, selections) => edit(editor, document, deleteLines(document, selections)),
    ],
    [
      `${primary}+shift+u`,
      (editor, document, selections) => edit(editor, document, toggleCase(document, selections)),
    ],
    [
      `${primary}+shift+Enter`,
      (editor, document, selections) =>
        edit(editor, document, startNewLineBefore(document, selections)),
    ],
    [
      mac ? "ctrl+j" : "ctrl+shift+j",
      (editor, document, selections) => edit(editor, document, joinLines(document, selections)),
    ],
    [
      "alt+shift+i",
      (editor, document, selections) => show(editor, addCaretPerSelectedLine(document, selections)),
    ],
    ...(platform === "linux"
      ? []
      : ([
          [`${primary}+alt+ArrowUp`, clone(-1)],
          [`${primary}+alt+ArrowDown`, clone(1)],
        ] as const)),
  ]);

  return (event, editor) => {
    const target = event.composedPath()[0];

    if (event.isComposing || event.keyCode === 229) return false;

    if (!(target instanceof HTMLElement && target.isContentEditable)) return false;

    if (event.key === "Alt") {
      if (!event.repeat && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
        const now = performance.now();

        cloning = altTapAt !== undefined && now - altTapAt <= DOUBLE_TAP_MS;
        altTapAt = cloning ? undefined : now;
      }

      return false;
    }

    altTapAt = undefined;

    if (!event.altKey) cloning = false;
    const chord = `${event.ctrlKey ? "ctrl+" : ""}${event.metaKey ? "meta+" : ""}${event.altKey ? "alt+" : ""}${event.shiftKey ? "shift+" : ""}`;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const code = event.code.startsWith("Key") ? event.code.slice(3).toLowerCase() : event.code;
    const run =
      cloning && chord === "alt+" && (event.key === "ArrowUp" || event.key === "ArrowDown")
        ? clone(event.key === "ArrowUp" ? -1 : 1)
        : (bindings.get(chord + key) ?? bindings.get(chord + code));
    const document = editor?.getEditState()?.document;
    const selections = editor?.getViewState().selections;

    if (
      run === undefined ||
      editor === undefined ||
      document === undefined ||
      selections === undefined
    ) {
      return false;
    }

    run(editor, document, selections);

    return true;
  };
}

function edit(editor: CommandEditor, document: TextDocument, command: CommandEdit): void {
  if (command.edits.length > 0) {
    editor.applyEdits(
      command.edits.map((change) => ({
        range: { start: document.positionAt(change.start), end: document.positionAt(change.end) },
        newText: change.text,
      })),
    );
  }

  const next = command.selections(document);

  if (command.edits.length > 0) document.setLastUndoSelectionsAfter(next);
  show(editor, next);
}

function show(editor: CommandEditor, selections: readonly EditorSelection[]): void {
  editor.setSelections(
    selections.map((selection) => ({
      start: selection.start,
      end: selection.end,
      direction:
        selection.direction === -1 ? "backward" : selection.direction === 1 ? "forward" : "none",
    })),
  );
}
