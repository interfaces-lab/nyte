import type { Editor } from "@nyte-ai/ui/diffs/edit";
import { indentUnit, TAB_COLUMNS } from "../editing/indentation.ts";
import { applyEditorEdits, requestFormat } from "./lsp.ts";
import type { LspFileRequest } from "./lsp.ts";

export async function formatEditor(input: {
  readonly editor: () => Editor<"file"> | undefined;
  readonly request: LspFileRequest;
  readonly current: () => boolean;
  readonly apply: (edit: () => void) => void;
  readonly say: (message: string, detail?: string) => void;
}): Promise<void> {
  const editor = input.editor();

  if (editor === undefined) return;
  const unit = indentUnit(input.request.path, editor.getText()) ?? "  ";
  const usesTabs = unit === "\t";
  const version = editor.getEditState()?.document.version;
  const edits = await requestFormat({
    ...input.request,
    tabSize: usesTabs ? TAB_COLUMNS : unit.length,
    insertSpaces: !usesTabs,
  });

  if (editor !== input.editor() || !input.current()) return;
  if (editor.getEditState()?.document.version !== version) {
    return input.say("Not formatted", "The text changed before the answer came.");
  }
  if (edits.length === 0) return input.say("Already formatted");
  input.apply(() => applyEditorEdits(editor, edits));
}
