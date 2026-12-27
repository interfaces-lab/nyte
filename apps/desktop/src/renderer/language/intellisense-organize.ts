import type { PopupEdit } from "./intellisense-format.ts";
import { requestCodeActions } from "./lsp.ts";
import type { CodeActionItem } from "./lsp.ts";

const TOP = { line: 0, character: 0 };

/** Asks the file's language server for its action of kind `source.organizeImports` and hands it to `apply`, or says that there is none. */
export async function organizeEditorImports(
  input: PopupEdit & { readonly apply: (action: CodeActionItem) => void },
): Promise<void> {
  const [action] = await requestCodeActions({
    ...input.request,
    range: { start: TOP, end: TOP },
    only: ["source.organizeImports"],
  });

  if (!input.current()) return;
  if (action === undefined) {
    return input.say("Nothing to organize", "The language server offers no change to the imports.");
  }
  input.apply(action);
}
