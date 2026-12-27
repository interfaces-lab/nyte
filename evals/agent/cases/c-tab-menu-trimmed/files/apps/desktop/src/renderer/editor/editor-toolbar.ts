import type { MenuItem } from "../ui/menu.ts";
import type { Shell } from "../ui/shell.ts";
import { openInBrowser, opensInBrowser } from "./open-in-browser.ts";
import type { EditorSession, OpenFile } from "./session.ts";

export type ToolbarButton = { readonly label: string; readonly press: () => void };

/** The buttons beside the open file's breadcrumb. */
export function toolbarButtons(
  file: OpenFile,
  session: EditorSession,
  shell: Shell,
): readonly ToolbarButton[] {
  if (!opensInBrowser(file.name)) return [];

  return [{ label: "Open in Browser", press: () => void openInBrowser(file, session, shell) }];
}

/** The items of the toolbar's … menu. */
export function moreMenu(file: OpenFile, shell: Shell): readonly MenuItem[] {
  return [
    { kind: "action", label: "Copy Path", run: () => shell.copyText(file.path) },
    { kind: "action", label: "Reveal in Finder", run: () => shell.revealInFinder(file.path) },
  ];
}
