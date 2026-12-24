import type { Editor } from "@nyte-ai/ui/diffs/edit";
import type { Dispatch, SetStateAction } from "react";
import { lineText } from "../editing/line-text.ts";
import { errorMessage } from "../../shared/error-message.ts";
import { renameSymbol, uncheckedNote } from "./engine.ts";
import { requestPrepareRename } from "./lsp.ts";
import type { LspPosition, LspPositionRequest, LspRange } from "./lsp.ts";
import type { IntellisensePopupState } from "./popups.tsx";

type RenamePopup = Extract<IntellisensePopupState, { readonly kind: "rename" }>;

interface RenameInput {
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
  readonly takePopupTicket: () => number;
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
        busy: false,
      });
    });
  };
  const submit = (target: RenamePopup, typed: string): void => {
    if (target.busy) return;
    const newName = target.partial?.newName ?? typed.trim();
    if (newName === "" || newName === target.name) return input.dismissToEditor();
    const failed = `Cannot rename ${target.name}`;
    input.setPopup({ ...target, busy: true });
    const mine = input.takePopupTicket();
    input.setApplyingEdit(true);
    void renameSymbol({
      ...input.posReq(target.position),
      newName,
      ...(target.partial === undefined ? {} : { expect: target.partial.id }),
    })
      .then((renamed) => {
        if (input.popupTicket() !== mine) return;
        switch (renamed.kind) {
          case "applied":
            return input.dismissToEditor();
          case "nothing":
            return input.showMessage(target.anchor, failed, "No document edits returned.");
          case "unavailable":
            return input.showMessage(target.anchor, failed, renamed.reason);
          case "partial":
            return input.setPopup({
              ...target,
              busy: false,
              partial: {
                newName,
                id: renamed.id,
                places: renamed.places,
                files: renamed.files,
                note: uncheckedNote(renamed.answer) ?? "Partial.",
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
