type Modifiers = Pick<KeyboardEvent, "metaKey" | "ctrlKey">;

/** ⌘ on a Mac and ⌃ elsewhere, without the other. */
export function primaryModifier(event: Modifiers, mac: boolean): boolean {
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** Whether nothing took a key yet: an input method, a terminal and an editor take the keys they read. */
export function freeKey(event: Pick<KeyboardEvent, "isComposing" | "defaultPrevented">): boolean {
  return !event.isComposing && !event.defaultPrevented;
}

/**
 * Whether a terminal leaves a key to its window: ⌘ on a Mac, and the window's own shortcuts with ⌃
 * and ⇧, ⌥ or Tab. ⌃ with a letter is the shell's.
 */
export function passesTerminal(
  event: KeyboardEvent,
  mac: boolean,
  shortcut: (event: KeyboardEvent, mac: boolean) => boolean,
): boolean {
  if (event.ctrlKey && event.code === "Backquote") return true;
  if (mac && event.metaKey) return true;
  if (!event.ctrlKey || !(event.shiftKey || event.altKey || event.key === "Tab")) return false;
  if (!mac && event.shiftKey && event.key.toLowerCase() === "v") return true;

  return shortcut(event, mac);
}
