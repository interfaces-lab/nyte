export interface UserEditState {
  readonly text: string;
  readonly saving: boolean;
  readonly error: string | undefined;
}

export type UserEditEvent =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "failed"; readonly error: string };

export type SaveDecision =
  | { readonly kind: "busy" }
  | { readonly kind: "empty"; readonly edit: UserEditState }
  | { readonly kind: "send"; readonly edit: UserEditState; readonly text: string };

export function beginEdit(text: string): UserEditState {
  return {
    text,
    saving: false,
    error: undefined,
  };
}

export function dismissible(edit: UserEditState, original: string): boolean {
  return !edit.saving && edit.text === original;
}

export function nextEdit(edit: UserEditState, event: UserEditEvent): UserEditState {
  switch (event.kind) {
    case "text":
      return { ...edit, text: event.text, error: undefined };
    case "failed":
      return { ...edit, saving: false, error: event.error };
    default: {
      const _exhaustive: never = event;

      return _exhaustive;
    }
  }
}

export function decideSave(edit: UserEditState): SaveDecision {
  if (edit.saving) return { kind: "busy" };

  if (edit.text.trim() === "") {
    return { kind: "empty", edit: { ...edit, error: "A message cannot be empty." } };
  }

  return {
    kind: "send",
    edit: { ...edit, saving: true, error: undefined },
    text: edit.text,
  };
}
