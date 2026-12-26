import { TextDocument } from "@nyte-ai/ui/diffs/edit";
import type { Editor, EditorChange, EditorSelection, TextEdit } from "@nyte-ai/ui/diffs/edit";

interface FakeEditorOptions {
  readonly selections?: EditorSelection[];
  readonly onChange?: (changes: readonly EditorChange[]) => void;
  readonly onSelectionChange?: () => void;
}

export function fakeEditor(text: string, options: FakeEditorOptions = {}) {
  const document = new TextDocument("file:///repo/a.ts", text);
  let selections = options.selections ?? [];
  const changes: EditorChange[][] = [];
  const editor = {
    getEditState: () => ({ document }),
    getFile: () => ({ name: "a.ts", contents: document.getText() }),
    getText: () => document.getText(),
    getViewState: () => ({ selections: selections.map((selection) => ({ ...selection })) }),
    applyEdits: (edits: TextEdit[]) => {
      const resolved = document.resolveEdits(edits).map((edit) => ({
        ...edit,
        range: { start: document.positionAt(edit.start), end: document.positionAt(edit.end) },
      }));
      document.applyEdits(edits, true, selections);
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
    undo: (): void => {
      const [change] = document.undo() ?? [];

      if (change !== undefined) options.onChange?.(change.changes);
    },
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the editor calls the code under test makes, over a real document
    editor: editor as unknown as Editor<"file">,
    document,
    selections: () => selections,
    selected: () =>
      selections.map((selection) =>
        document.getText({ start: selection.start, end: selection.end }),
      ),
  };
}
