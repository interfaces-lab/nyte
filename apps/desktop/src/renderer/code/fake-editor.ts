import { TextDocument } from "@nyte-ai/ui/diffs/edit";
import type { Editor, EditorChange, EditorSelection, TextEdit } from "@nyte-ai/ui/diffs/edit";

interface FakeEditorOptions {
  /** Called with each edit's changes, as Pierre reports them through `onChange`. */
  readonly onChange?: (changes: readonly EditorChange[]) => void;
  /** Called after the selections are set. */
  readonly onSelectionChange?: () => void;
}

/**
 * A stand-in for Pierre's file editor over a real `TextDocument`: edits change the document and report their
 * changes, and selections are kept as set.
 */
export function fakeEditor(text: string, options: FakeEditorOptions = {}) {
  const document = new TextDocument("file:///repo/a.ts", text);
  let selections: EditorSelection[] = [];
  const changes: EditorChange[][] = [];
  const editor = {
    getEditState: () => ({ document }),
    getViewState: () => ({ selections: selections.map((selection) => ({ ...selection })) }),
    applyEdits: (edits: TextEdit[]) => {
      const resolved = document.resolveEdits(edits).map((edit) => ({
        ...edit,
        range: { start: document.positionAt(edit.start), end: document.positionAt(edit.end) },
      }));
      document.applyEdits(edits);
      changes.push(resolved);
      options.onChange?.(resolved);
    },
    setSelections: (
      next: readonly {
        start: { line: number; character: number };
        end: { line: number; character: number };
        direction: string;
      }[],
    ) => {
      selections = next.map((selection) => ({
        start: selection.start,
        end: selection.end,
        direction:
          selection.direction === "backward" ? -1 : selection.direction === "forward" ? 1 : 0,
      }));
      options.onSelectionChange?.();
    },
  };

  return {
    changes,
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the editor calls the code under test makes, over a real document
    editor: editor as unknown as Editor<"file">,
    document,
    selected: () =>
      selections.map((selection) =>
        document.getText({ start: selection.start, end: selection.end }),
      ),
  };
}
