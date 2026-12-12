/** A composer's text and selection, as offsets into the text. */
export interface ComposerDocumentState {
  readonly text: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

/** Whether two {@linkcode ComposerDocumentState} values hold the same text and selection. */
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
