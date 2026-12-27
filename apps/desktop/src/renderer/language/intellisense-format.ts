import type { Editor } from "@nyte-ai/ui/diffs/edit";
import { indentUnit, TAB_COLUMNS } from "../editing/indentation.ts";
import { applyEditorEdits, requestFormat } from "./lsp.ts";
import type { LspFileRequest } from "./lsp.ts";

/** What a command that edits the whole file, as formatting does, is given while its popup waits for the server. */
export interface PopupEdit {
  readonly request: LspFileRequest;
  /** False once another popup has taken over. */
  readonly current: () => boolean;
  readonly say: (message: string, detail?: string) => void;
}

export async function formatEditor(
  input: PopupEdit & {
    readonly editor: () => Editor<"file"> | undefined;
    readonly apply: (edit: () => void) => void;
  },
): Promise<void> {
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
