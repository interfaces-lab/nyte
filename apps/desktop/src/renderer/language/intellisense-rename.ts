import type { Editor } from "@nyte-ai/ui/diffs/edit";
import type { Dispatch, SetStateAction } from "react";
import { lineText } from "../editing/line-text.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { renameSymbol } from "./engine.ts";
import { servedLanguage } from "./languages.ts";
import { requestPrepareRename } from "./lsp.ts";
import type { LspPosition, LspPositionRequest, LspRange } from "./lsp.ts";
import type { IntellisensePopupState } from "./popups.tsx";

export const NOTHING_TO_CHANGE = "Nothing to change.";

const UNCHECKED_NAMES: Readonly<Record<string, RegExp>> = {
  "TypeScript and JavaScript": /^#?[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u,
  Python: /^[\p{ID_Start}_]\p{ID_Continue}*$/u,
};

/**
 * Whether a name can take the place of another in a file. Asked only for the languages whose
 * servers write any text as a name. Text that was no name before, such as
 * a path in an import or a string, may become any text.
 */
export function canRename(path: string, from: string, to: string): boolean {
  const name = UNCHECKED_NAMES[servedLanguage(path) ?? ""];

  return name === undefined || !name.test(from) || name.test(to);
}

type RenamePopup = Extract<IntellisensePopupState, { readonly kind: "rename" }>;

interface RenameInput {
  readonly path: string;
  readonly editor: () => Editor<"file"> | undefined;
  readonly posReq: (position: LspPosition, signal?: AbortSignal) => LspPositionRequest;
  readonly anchorForPosition: (position: LspPosition) => {
    readonly word: { readonly name: string; readonly range: LspRange } | undefined;
    readonly place: DOMRect;
  };
  readonly rangeRect: (range: LspRange) => DOMRect | undefined;
  readonly currentCaret: () => LspPosition | undefined;
  readonly runPopupTask: (
    place: DOMRect,
    busyLabel: string,
    errorLabel: string,
    task: (signal: AbortSignal, mine: number) => Promise<void>,
  ) => void;
  readonly showMessage: (anchor: DOMRect, message: string, detail?: string) => void;
  readonly setPopup: Dispatch<SetStateAction<IntellisensePopupState | undefined>>;
  readonly dismissToEditor: () => void;
  readonly popupTicket: () => number;
  /** Takes the popup over. What closes it aborts the signal. */
  readonly takePopup: () => { readonly signal: AbortSignal; readonly mine: number };
  readonly setApplyingEdit: (applying: boolean) => void;
}

export function createRename(input: RenameInput) {
  const startAt = (): void => {
    const editor = input.editor();
    const targetPos = input.currentCaret();
    if (editor === undefined || targetPos === undefined) return;
    const { word, place } = input.anchorForPosition(targetPos);
    input.runPopupTask(place, "Preparing rename…", "Cannot rename here", async (signal, mine) => {
      const prepared = await requestPrepareRename(input.posReq(targetPos, signal)).catch(
        () => undefined,
      );
      if (input.popupTicket() !== mine) return;
      const name =
        prepared !== undefined && prepared.placeholder !== ""
          ? prepared.placeholder
          : prepared !== undefined
            ? (lineText(editor, prepared.range.start.line) ?? "").slice(
                prepared.range.start.character,
                prepared.range.end.character,
              )
            : word?.name;
      if (name === undefined || name === "") {
        return input.showMessage(place, "This symbol cannot be renamed");
      }
      input.setPopup({
        kind: "rename",
        anchor: (prepared === undefined ? undefined : input.rangeRect(prepared.range)) ?? place,
        position: targetPos,
        name,
        quoted:
          prepared !== undefined &&
          /["'`]/u.test(
            (lineText(editor, prepared.range.start.line) ?? "").charAt(
              prepared.range.start.character - 1,
            ),
          ),
        busy: false,
      });
    });
  };
  const submit = (target: RenamePopup, typed: string): void => {
    if (target.busy) return;
    const newName = target.partial?.newName ?? typed.trim();
    if (newName === "" || newName === target.name) return input.dismissToEditor();
    if (!target.quoted && !canRename(input.path, target.name, newName)) {
      return input.setPopup({ ...target, problem: `“${newName}” can’t be a name here.` });
    }
    const failed = `Cannot rename ${target.name}`;
    input.setPopup({ ...target, busy: true, problem: undefined });
    const { signal, mine } = input.takePopup();
    input.setApplyingEdit(true);
    void renameSymbol({
      ...input.posReq(target.position, signal),
      newName,
      ...(target.partial === undefined ? {} : { expect: target.partial.id }),
    })
      .then((renamed) => {
        if (input.popupTicket() !== mine) return;
        switch (renamed.kind) {
          case "applied":
            return input.dismissToEditor();
          case "nothing":
            return input.showMessage(target.anchor, failed, NOTHING_TO_CHANGE);
          case "unavailable":
            return input.showMessage(target.anchor, failed, renamed.reason);
          case "partial":
            return input.setPopup({
              ...target,
              busy: false,
              problem: undefined,
              partial: {
                newName,
                id: renamed.id,
                places: renamed.places,
                files: renamed.files,
                unchecked: renamed.unchecked,
                note: renamed.note,
              },
            });
          default: {
            const exhaustive: never = renamed;

            return exhaustive;
          }
        }
      })
      .catch((cause: unknown) => {
        if (input.popupTicket() === mine) {
          input.showMessage(target.anchor, failed, errorMessage(cause));
        }
      })
      .finally(() => input.setApplyingEdit(false));
  };

  return { startAt, submit };
}
