export interface ComposerDocumentState {
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

export function sameComposerDocument(
  left: ComposerDocumentState,
  right: ComposerDocumentState,
): boolean {
  return (
    left.text === right.text &&
    left.selectionStart === right.selectionStart &&
    left.selectionEnd === right.selectionEnd
  );
}
