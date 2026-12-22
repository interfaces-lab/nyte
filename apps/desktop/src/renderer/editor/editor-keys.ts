import type { EditorKeyCommand, KeyChord } from "../language/intellisense-keys.ts";

/** The main window's own language keys, which are JetBrains' where Nyte Code's are VS Code's. */
export function workbenchKeyCommand(event: KeyChord, mac: boolean): EditorKeyCommand | undefined {
  const { altKey: alt, ctrlKey: ctrl, metaKey: meta, shiftKey: shift, code } = event;
  const primary = mac ? meta && !ctrl : ctrl && !meta;

  if (code === "KeyB" && !alt) {
    if (shift && (primary || (mac && ctrl && !meta))) return "goToTypeDefinition";
    if (primary && !shift) return "goToDefinition";
  }
  if (
    mac
      ? (code === "Space" && alt && !meta && !ctrl) ||
        (code === "KeyY" && primary && !alt && !shift)
      : code === "KeyI" && primary && shift && !alt
  ) {
    return "peekDefinition";
  }

  return undefined;
}
