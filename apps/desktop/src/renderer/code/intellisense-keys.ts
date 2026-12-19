/** The editor action a key runs, before Pierre sees it. */
export type EditorKeyCommand =
  | "triggerCompletion"
  | "triggerParameterHints"
  | "goToDefinition"
  | "findReferences"
  | "goToImplementation"
  | "startRename"
  | "openCodeActions"
  | "formatDocument"
  | "showHover"
  | "showCallHierarchy";

interface KeyChord {
  readonly key: string;
  readonly code: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

/**
 * VS Code's default keys for the language commands, where they don't clash with Nyte's: ⌃Space completes, ⇧⌘Space
 * (⌃⇧Space off the Mac) shows parameter hints, F12 goes to the definition, ⇧F12 finds references, ⌘F12 (⌃F12) goes
 * to the implementations, F2 or ⇧F6 renames, ⌘. or ⌥Enter opens code actions, ⇧⌥F formats, F1 shows the hover and
 * ⇧⌥H the call hierarchy. Go to Type Definition has no key in VS Code, so it has none here.
 */
export function editorKeyCommand(event: KeyChord, mac: boolean): EditorKeyCommand | undefined {
  const { altKey: alt, ctrlKey: ctrl, metaKey: meta, shiftKey: shift } = event;
  const primary = mac ? meta && !ctrl : ctrl && !meta;

  if (event.code === "Space" && !alt) {
    if (ctrl && !meta && !shift) return "triggerCompletion";
    if (primary && shift) return "triggerParameterHints";

    return undefined;
  }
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
  if (shift && alt && !ctrl && !meta && event.code === "KeyH") return "showCallHierarchy";
  if (event.key === "F1" && !alt && !ctrl && !meta && !shift) return "showHover";

  return undefined;
}
