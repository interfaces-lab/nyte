import type {
  ModelsView,
  StoreFile as MessageFile,
  StoreModel,
  StoreThinking,
} from "../server/client.ts";
import type { ComposerAttachment as ComposerImageAttachment } from "./composer-attachment.ts";
import type { ComposerDocumentState } from "./composer-document.ts";

export interface BranchModelChoice {
  readonly model: StoreModel | undefined;
  readonly thinkingLevel: StoreThinking | undefined;
}

export interface BranchModelPicker extends BranchModelChoice {
  readonly catalog: ModelsView | undefined;
}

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
  readonly attachments: readonly ComposerImageAttachment[];
  readonly files: readonly MessageFile[];
}

export interface UserEditState extends BranchModelChoice {
  readonly document: ComposerDocumentState;
  readonly attachments: readonly ComposerImageAttachment[];
  readonly kept: readonly MessageFile[];
  readonly attachmentReads: number;
  readonly attachmentError: string | undefined;
  readonly saving: boolean;
  readonly error: string | undefined;
}

export type UserEditEvent =
  | { readonly kind: "document"; readonly document: ComposerDocumentState }
  | { readonly kind: "reading"; readonly delta: 1 | -1 }
  | {
      readonly kind: "attached";
      readonly attachments: readonly ComposerImageAttachment[];
      readonly error: string | undefined;
    }
  | { readonly kind: "model"; readonly change: ModelPickerChange }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "removed-kept"; readonly file: MessageFile }
  | { readonly kind: "removed-attachment"; readonly id: string };

export type SaveDecision =
  | { readonly kind: "busy" }
  | { readonly kind: "empty"; readonly edit: UserEditState }
  | { readonly kind: "send"; readonly edit: UserEditState; readonly choice: BranchModelChoice };

export function beginEdit(
  content: UserContent,
  branch: BranchModelPicker | undefined,
): UserEditState {
  const { text } = content;

  return {
    document: { text, selectionStart: text.length, selectionEnd: text.length },
    attachments: [],
    kept: content.files,
    attachmentReads: 0,
    attachmentError: undefined,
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
    edit.attachmentReads === 0 &&
    edit.document.text === content.text &&
    edit.attachments.length === 0 &&
    edit.kept.length === content.files.length &&
    edit.model?.provider === branch?.model?.provider &&
    edit.model?.id === branch?.model?.id &&
    edit.thinkingLevel === branch?.thinkingLevel
  );
}

export function nextEdit(edit: UserEditState, event: UserEditEvent): UserEditState {
  switch (event.kind) {
    case "document":
      return { ...edit, document: event.document, error: undefined };
    case "reading":
      return { ...edit, attachmentReads: edit.attachmentReads + event.delta };
    case "attached":
      return {
        ...edit,
        attachments: [...edit.attachments, ...event.attachments],
        attachmentError: event.error,
      };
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
    case "removed-attachment":
      return {
        ...edit,
        attachments: edit.attachments.filter((attachment) => attachment.id !== event.id),
        attachmentError: undefined,
      };
    default: {
      const _exhaustive: never = event;

      return _exhaustive;
    }
  }
}

export function decideSave(edit: UserEditState, draft: ComposerContent): SaveDecision {
  if (edit.saving) return { kind: "busy" };

  if (draft.text.trim() === "" && draft.attachments.length === 0 && draft.files.length === 0) {
    return { kind: "empty", edit: { ...edit, error: "A message cannot be empty." } };
  }

  return {
    kind: "send",
    edit: { ...edit, saving: true, error: undefined },
    choice: { model: edit.model, thinkingLevel: edit.thinkingLevel },
  };
}
