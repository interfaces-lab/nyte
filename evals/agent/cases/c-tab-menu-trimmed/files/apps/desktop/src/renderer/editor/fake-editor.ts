import type { MenuItem } from "../ui/menu.ts";
import type { Shell } from "../ui/shell.ts";
import type { EditorSession, OpenFile } from "./session.ts";

/** A session over fixed files that writes each call it gets to `calls`. */
export function fakeSession(files: readonly OpenFile[], calls: string[]): EditorSession {
  return {
    files: () => files,
    active: () => files[0]?.path ?? null,
    activate: (path) => calls.push(`activate ${path}`),
    keepOpen: (path) => calls.push(`keepOpen ${path}`),
    save: async (path) => void calls.push(`save ${path}`),
    close: (path) => calls.push(`close ${path}`),
  };
}

/** A window that writes each call it gets to `calls` and keeps the menus it showed. */
export function fakeShell(calls: string[]): Shell & { readonly menus: (readonly MenuItem[])[] } {
  const menus: (readonly MenuItem[])[] = [];

  return {
    menus,
    showMenu: (items) => void menus.push(items),
    openBrowserTab: (path) => calls.push(`openBrowserTab ${path}`),
    revealInFinder: (path) => calls.push(`revealInFinder ${path}`),
    copyText: (text) => calls.push(`copyText ${text}`),
  };
}
