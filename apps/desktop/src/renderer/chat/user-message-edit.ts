import type { StoreFile as MessageFile, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import type { ComposerDocumentState } from "../composer/composer-document.ts";
import type { BranchModelChoice, BranchModelPicker } from "./user-message.tsx";

/** A sent message as the editor opens it: its text as typed, and its files. */
export interface UserContent {
  readonly text: string;
  readonly files: readonly MessageFile[];
}

export interface ModelPickerChange {
  readonly option: StoreModel;
  readonly thinkingLevel: StoreThinking | undefined;
}

export interface ComposerContent {
  readonly text: string;
  readonly files: readonly MessageFile[];
}

const contentDraftText = (content: UserContent): string => content.text;

const messageFiles = (content: UserContent): readonly MessageFile[] => content.files;

export interface UserEditState extends BranchModelChoice {
  readonly document: ComposerDocumentState;
  readonly kept: readonly MessageFile[];
  readonly saving: boolean;
  readonly error: string | undefined;
}

export type UserEditEvent =
  | { readonly kind: "document"; readonly document: ComposerDocumentState }
  | { readonly kind: "model"; readonly change: ModelPickerChange }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "removed-kept"; readonly file: MessageFile };

export type SaveDecision =
  | { readonly kind: "busy" }
  | { readonly kind: "empty"; readonly edit: UserEditState }
  | { readonly kind: "send"; readonly edit: UserEditState; readonly choice: BranchModelChoice };

export function beginEdit(
  content: UserContent,
  branch: BranchModelPicker | undefined,
): UserEditState {
  const text = contentDraftText(content);

  return {
    document: { text, selectionStart: text.length, selectionEnd: text.length },
    kept: messageFiles(content),
    saving: false,
    error: undefined,
    model: branch?.model,
    thinkingLevel: branch?.thinkingLevel,
  };
}

export function dismissible(
  edit: UserEditState,
  content: UserContent,
  branch: BranchModelPicker | undefined,
): boolean {
  return (
    !edit.saving &&
    edit.document.text === contentDraftText(content) &&
    edit.kept.length === messageFiles(content).length &&
    edit.model?.provider === branch?.model?.provider &&
    edit.model?.id === branch?.model?.id &&
    edit.thinkingLevel === branch?.thinkingLevel
  );
}

export function nextEdit(edit: UserEditState, event: UserEditEvent): UserEditState {
  switch (event.kind) {
    case "document":
      return { ...edit, document: event.document, error: undefined };
    case "model":
      return {
        ...edit,
        model: event.change.option,
        thinkingLevel: event.change.thinkingLevel,
      };
    case "failed":
      return { ...edit, saving: false, error: event.error };
    case "removed-kept":
      return { ...edit, kept: edit.kept.filter((kept) => kept !== event.file) };
    default: {
      const _exhaustive: never = event;

      return _exhaustive;
    }
  }
}

export function decideSave(edit: UserEditState, draft: ComposerContent): SaveDecision {
  if (edit.saving) return { kind: "busy" };

  if (draft.text.trim() === "" && draft.files.length === 0) {
    return { kind: "empty", edit: { ...edit, error: "A message cannot be empty." } };
  }

  return {
    kind: "send",
    edit: { ...edit, saving: true, error: undefined },
    choice: { model: edit.model, thinkingLevel: edit.thinkingLevel },
  };
}
