import { shortcutCommand } from "./app-commands.ts";

interface WindowKeys {
  readonly mac: boolean;
  readonly hasHost: boolean;
  readonly hasWindows: boolean;
  readonly reviewing: () => boolean;
  readonly run: (command: string) => void;
}

const REVIEWS: ReadonlySet<string> = new Set(["review-keep", "review-undo"]);
const PLACES: ReadonlySet<string> = new Set(["go-back", "go-forward"]);

/** Runs the window's shortcut commands, taking the ones the code editor also binds before it can. */
export function listenForWindowKeys(keys: WindowKeys): () => void {
  const listeners = new AbortController();
  const read = (event: KeyboardEvent): string | null => {
    const command = shortcutCommand(event, keys.hasHost, keys.hasWindows, keys.mac);
    const { target } = event;
    const typing =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable);

    return typing && command?.startsWith("review-") === true ? null : command;
  };
  const takeBeforeEditor = (event: KeyboardEvent): void => {
    const command = read(event);

    if (command === null) return;
    if (!PLACES.has(command) && !(REVIEWS.has(command) && keys.reviewing())) return;
    event.preventDefault();
    event.stopPropagation();
    keys.run(command);
  };
  const takeRest = (event: KeyboardEvent): void => {
    const command = read(event);

    if (command === null) return;
    event.preventDefault();
    keys.run(command);
  };

  // WARNING: the code editor has these keys too and prevents them, so the window takes them first.
  window.addEventListener("keydown", takeBeforeEditor, { capture: true, signal: listeners.signal });
  window.addEventListener("keydown", takeRest, { signal: listeners.signal });

  return () => listeners.abort();
}
