import type { IdChat } from "@nyte-ai/sdk/server";
import { fileActions } from "../editor/file-store.ts";
import { launchTerminal } from "../terminal/terminal-tabs.ts";
import type { LaunchKind, WorkbenchChangesScope, WorkbenchViewKey } from "./model.ts";
import { absolutePath, workspaceFile } from "./paths.ts";
import { resolvePaneAction } from "../layout/pane-actions.ts";
import type { PaneLimits } from "../layout/pane-actions.ts";
import { findGroup, shownPane, visibleGroups } from "../layout/tree.ts";
import { workbench } from "./store.ts";
import { layoutHandle } from "./workbench-frame.ts";
import { groupSlots, primaryGroup } from "./workbench-layout.ts";

const UNCOMMITTED: WorkbenchChangesScope = { kind: "uncommitted" };

const NO_SPLITS: PaneLimits = { splits: false, maxGroups: undefined };

export function openChanges(
  view: WorkbenchViewKey,
  scope: WorkbenchChangesScope,
  path: string | null,
): void {
  workbench.dispatch(view, { kind: "open-changes", id: crypto.randomUUID(), scope, path });
}

/** Opens a web page in a Browser tab, or shows the tab already on it; the old `openUrl`. */
export function openUrl(view: WorkbenchViewKey, url: string, activate = true): void {
  workbench.dispatch(view, {
    kind: "open",
    tab: { id: crypto.randomUUID(), kind: "browser", url, surface: null },
    activate,
  });
}

/**
 * Pins a version of a chat's canvas in a Canvas tab, or shows the tab already pinned to it. The
 * tab stays on that version when the agent adds newer ones.
 */
export function pinCanvas(
  view: WorkbenchViewKey,
  canvas: { readonly chat: IdChat; readonly canvas: string; readonly version: number },
): void {
  workbench.dispatch(view, {
    kind: "open",
    tab: { id: crypto.randomUUID(), kind: "canvas", ...canvas },
    activate: true,
  });
}

/** Opens a tab from the workbench's New Tab menu, the old `launch`: the Editor and Changes are singletons, and each Terminal and Browser is a new one. */
export function launch(view: WorkbenchViewKey, kind: LaunchKind): void {
  if (kind === "terminal") {
    launchTerminal(view);

    return;
  }

  if (kind === "browser") {
    workbench.dispatch(view, {
      kind: "add",
      tab: { id: crypto.randomUUID(), kind: "browser", url: "about:blank", surface: null },
      activate: true,
    });

    return;
  }

  if (kind === "changes") {
    const open = workbench.getView(view).tabs.find((tab) => tab.kind === "changes");

    if (open === undefined) openChanges(view, UNCOMMITTED, null);
    else workbench.dispatch(view, { kind: "activate", id: open.id });

    return;
  }

  workbench.dispatch(view, {
    kind: "open",
    tab: { id: crypto.randomUUID(), kind: "editor" },
    activate: true,
  });
}

/**
 * Shows or hides a folder's workbench, the old titlebar toggle and `workbench.toggle`. One with no
 * tab opens on the rail.
 */
export function toggleWorkbench(view: WorkbenchViewKey): void {
  workbench.dispatch(view, { kind: "toggle" });
}

/**
 * Opens a file a chat names in the folder's Editor, the old reference opener: a path:line link, a
 * tool line or an @-mention. A path may be relative to the folder; with lines the editor lands on
 * them. It opens as a preview tab, which the next preview replaces until it is edited or pinned.
 * A folder shows in the explorer instead.
 */
export function openFile(
  folder: WorkbenchViewKey,
  path: string,
  lines?: { readonly start: number; readonly end: number },
  kind: "file" | "folder" = "file",
): void {
  const absolute = absolutePath(path, folder);

  if (kind === "folder") {
    const inside = workspaceFile(absolute, [folder]);

    if (inside !== undefined) fileActions.reveal(folder, `${inside.relative}/`);

    return;
  }

  fileActions.open(folder, {
    path: absolute,
    preview: true,
    target:
      lines === undefined
        ? undefined
        : lines.start === lines.end
          ? { kind: "position", line: lines.start }
          : { kind: "lines", lines },
  });
}

/**
 * The old `terminal.toggle`. A shell in a group of its own, the old dock, folds that group away
 * when it has the focus and otherwise shows and focuses it. Else it hides the workbench while a
 * shell is in front, shows the first shell, or opens one when the folder has none.
 */
export function toggleTerminal(view: WorkbenchViewKey): void {
  const state = workbench.getView(view);
  const active = state.tabs.find((tab) => tab.id === state.active);
  const terminal = state.tabs.find((tab) => tab.kind === "terminal" && tab.owner === "user");
  const layout = state.layout;
  const dock =
    terminal === undefined || layout === null ? undefined : findGroup(layout.root, terminal.id);
  const primary = layout === null ? undefined : primaryGroup(layout);

  if (state.expanded && layout !== null && dock !== undefined && dock.id !== primary?.id) {
    const shown = visibleGroups(layout).some((group) => group.id === dock.id);
    const focused = groupSlots(dock).includes(layout.focus[0]);
    const action = shown && focused ? "pane.collapse" : "pane.focus";
    const pane = shownPane(dock).id;
    const handle = layoutHandle(view);

    if (handle === undefined) {
      const outcome = resolvePaneAction(layout, action, pane, NO_SPLITS);

      const changes =
        outcome?.kind === "tree"
          ? outcome.changes
          : outcome?.kind === "focus"
            ? [{ kind: "focus", pane: outcome.pane } as const]
            : [];

      for (const change of changes) workbench.dispatch(view, { kind: "layout", action: change });
    } else handle.dispatch(action, pane);

    return;
  }

  if (state.expanded && active?.kind === "terminal") workbench.dispatch(view, { kind: "toggle" });
  else if (terminal !== undefined) workbench.dispatch(view, { kind: "activate", id: terminal.id });
  else launchTerminal(view);
}

/** The old terminal chords: Ctrl+` toggles the terminal and Ctrl+Shift+` opens a new one, on every platform. */
export function terminalChord(
  event: Pick<
    KeyboardEvent,
    "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing"
  >,
): "toggle" | "new" | undefined {
  if (event.isComposing || event.code !== "Backquote" || !event.ctrlKey) return undefined;

  if (event.metaKey || event.altKey) return undefined;

  return event.shiftKey ? "new" : "toggle";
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
