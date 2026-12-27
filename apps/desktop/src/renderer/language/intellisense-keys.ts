export type EditorKeyCommand =
  | "triggerCompletion"
  | "triggerParameterHints"
  | "goToDefinition"
  | "findReferences"
  | "goToTypeDefinition"
  | "goToImplementation"
  | "peekDefinition"
  | "startRename"
  | "openCodeActions"
  | "formatDocument"
  | "organizeImports"
  | "showHover"
  | "showCallHierarchy";

const CHANGES: ReadonlySet<EditorKeyCommand> = new Set([
  "triggerCompletion",
  "startRename",
  "openCodeActions",
  "formatDocument",
  "organizeImports",
]);

/** Whether a command changes no text, so that it is there for a file that is only read. */
export function readsOnly(command: EditorKeyCommand): boolean {
  return !CHANGES.has(command);
}

export interface KeyChord {
  readonly key: string;
  readonly code: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

export function editorKeyCommand(event: KeyChord, mac: boolean): EditorKeyCommand | undefined {
  const { altKey: alt, ctrlKey: ctrl, metaKey: meta, shiftKey: shift } = event;
  const primary = mac ? meta && !ctrl : ctrl && !meta;

  if (event.code === "Space" && !alt) {
    if (ctrl && !meta && !shift) return "triggerCompletion";
    if (primary && shift) return "triggerParameterHints";

    return undefined;
  }
  if (event.key === "Escape" && alt && !ctrl && !meta && !shift) return "triggerCompletion";
  if (event.key === "F12" && !alt) {
    if (!ctrl && !meta) return shift ? "findReferences" : "goToDefinition";

    return primary && !shift ? "goToImplementation" : undefined;
  }
  if (!alt && !ctrl && !meta && ((!shift && event.key === "F2") || (shift && event.key === "F6"))) {
    return "startRename";
  }
  if (
    (primary && !alt && !shift && event.code === "Period") ||
    (alt && !ctrl && !meta && !shift && event.key === "Enter")
  ) {
    return "openCodeActions";
  }
  if (shift && alt && !ctrl && !meta && event.code === "KeyF") return "formatDocument";
  if (shift && alt && !ctrl && !meta && event.code === "KeyO") return "organizeImports";
  if (shift && alt && !ctrl && !meta && event.code === "KeyH") return "showCallHierarchy";
  if (event.key === "F1" && !alt && !ctrl && !meta && !shift) return "showHover";

  return undefined;
}
