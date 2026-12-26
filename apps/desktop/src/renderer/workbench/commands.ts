import { freeKey, primaryModifier } from "../lib/window-keys.ts";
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

export function openUncommittedChanges(view: WorkbenchViewKey): void {
  const open = workbench.getView(view).tabs.find((tab) => tab.kind === "changes");

  if (open === undefined) openChanges(view, UNCOMMITTED, null);
  else workbench.dispatch(view, { kind: "activate", id: open.id });
}

export function toggleWorkbench(view: WorkbenchViewKey): void {
  workbench.dispatch(view, { kind: "toggle" });
}

export function togglesWorkbench(
  event: Pick<
    KeyboardEvent,
    "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "defaultPrevented" | "isComposing"
  >,
  mac: boolean,
): boolean {
  if (!freeKey(event) || event.shiftKey || !event.altKey || event.code !== "KeyB") return false;

  return primaryModifier(event, mac);
}

export function repositoryPath(path: string, roots: readonly (string | undefined)[]): string {
  for (const root of roots) {
    if (root === undefined || root === "") continue;
    const prefix = root.endsWith("/") ? root : `${root}/`;

    if (path.startsWith(prefix)) return path.slice(prefix.length);
  }

  return path;
}

export function openChatChanges(
  folder: string,
  roots: readonly (string | undefined)[],
  path: string | null,
): void {
  openChanges(folder, { kind: "thread" }, path === null ? null : repositoryPath(path, roots));
}
