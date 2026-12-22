import { parseDiffFromFile } from "@nyte-ai/ui/diffs";
import type { Editor, TextEdit } from "@nyte-ai/ui/diffs/edit";

/**
 * Pierre remaps a caret inside an edit to its end, so edits as small as the change keep every caret outside them
 * where it was.
 */
export function replaceContents(
  editor: Pick<Editor, "getFile" | "getText" | "applyEdits">,
  contents: string,
): void {
  if (editor.getFile() === undefined) return;
  const previous = editor.getText();

  if (previous === contents) return;
  editor.applyEdits([...lineEdits(previous, contents)]);
}

export function lineEdits(previous: string, next: string): readonly TextEdit[] {
  const diff = parseDiffFromFile({ name: "a", contents: previous }, { name: "a", contents: next });
  const rows = previous.split(/\r\n|\r|\n/u);
  const last = rows.length - 1;
  const end = { line: last, character: rows[last]?.length ?? 0 };

  return diff.hunks.flatMap((hunk) =>
    hunk.hunkContent.flatMap((content) => {
      if (content.type === "context") return [];
      const from = content.deletionLineIndex;
      const through = from + content.deletions;

      return [
        {
          range: {
            start: { line: from, character: 0 },
            end: through > last ? end : { line: through, character: 0 },
          },
          newText: diff.additionLines
            .slice(content.additionLineIndex, content.additionLineIndex + content.additions)
            .join(""),
        },
      ];
    }),
  );
}
