import type { WorkbenchChangesScope, WorkbenchViewKey } from "./model.ts";
import { workbench } from "./store.ts";

const UNCOMMITTED: WorkbenchChangesScope = { kind: "uncommitted" };

export function openChanges(
  view: WorkbenchViewKey,
  scope: WorkbenchChangesScope,
  path: string | null,
): void {
  workbench.dispatch(view, { kind: "open-changes", id: crypto.randomUUID(), scope, path });
}

/**
 * Shows or hides a folder's workbench panel, the old titlebar toggle and `workbench.toggle`. The
 * panel holds only the Changes tab here, so one that has none opens it on Uncommitted.
 */
export function toggleWorkbench(view: WorkbenchViewKey): void {
  const state = workbench.getView(view);

  if (!state.expanded && !state.tabs.some((tab) => tab.kind === "changes")) {
    openChanges(view, UNCOMMITTED, null);

    return;
  }

  workbench.dispatch(view, { kind: "toggle" });
}

/** The old `workbench.toggle` chord, ⌘⌥B on a Mac and Ctrl+Alt+B elsewhere. */
export function togglesWorkbench(
  event: Pick<
    KeyboardEvent,
    "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing"
  >,
  mac: boolean,
): boolean {
  if (event.isComposing || event.shiftKey || !event.altKey || event.code !== "KeyB") return false;

  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/**
 * A file the chat changed, as its path inside the repository. The Files Changed card names files
 * by absolute path or by path in the repository; `roots` are the repository's root and the chat's
 * folder, either of which a path may start with.
 */
export function repositoryPath(path: string, roots: readonly (string | undefined)[]): string {
  for (const root of roots) {
    if (root === undefined || root === "") continue;
    const prefix = root.endsWith("/") ? root : `${root}/`;

    if (path.startsWith(prefix)) return path.slice(prefix.length);
  }

  return path;
}

/**
 * Opens the chat folder's Changes on This Chat, the old Files Changed card's Review and row
 * clicks; with a path it scrolls to that file.
 */
export function openChatChanges(
  folder: string,
  roots: readonly (string | undefined)[],
  path: string | null,
): void {
  openChanges(folder, { kind: "thread" }, path === null ? null : repositoryPath(path, roots));
}
