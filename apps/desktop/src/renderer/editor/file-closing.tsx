import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { useRef } from "react";
import { EDITOR_SLOT } from "../workbench/model.ts";
import type { WorkbenchTabId, WorkbenchViewKey } from "../workbench/model.ts";
import { fileActions } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";

/** Closes a file and returns focus to the tab that asked, or the nearest one left. Its confirmation asks before a close drops unsaved changes. */
export function useFileClosing({
  viewKey,
  pendingFile,
}: {
  readonly viewKey: WorkbenchViewKey;
  readonly pendingFile: FileTab | undefined;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const closeOrigin = useRef<WorkbenchTabId | undefined>(undefined);

  const restoreFileFocus = (): HTMLElement | null =>
    (closeOrigin.current === undefined
      ? null
      : document.getElementById(`${viewKey}-file-tab-${closeOrigin.current}`)) ??
    panelRef.current?.querySelector<HTMLElement>(
      '[data-editor-tabs] [role="tab"][aria-selected="true"]',
    ) ??
    document.getElementById(`${viewKey}-tab-${EDITOR_SLOT}`) ??
    document.getElementById("workbench-toggle");

  const closeFile = (id: WorkbenchTabId): void => {
    closeOrigin.current = id;

    if (!fileActions.close(viewKey, id)) return;
    closeOrigin.current = undefined;
    requestAnimationFrame(() => restoreFileFocus()?.focus());
  };

  const confirmation = (
    <ConfirmDialog
      open={pendingFile !== undefined}
      pending={pendingFile?.saving === true}
      finalFocus={restoreFileFocus}
      title="Discard Changes"
      description={
        <span aria-live="polite">{`Your changes to ${pendingFile?.displayPath ?? "this file"} will be lost.`}</span>
      }
      confirmLabel="Discard Changes"
      onClose={() => {
        closeOrigin.current = pendingFile?.id;
        fileActions.cancelClose(viewKey);
      }}
      onConfirm={() => {
        closeOrigin.current = undefined;
        fileActions.discardClose(viewKey);
      }}
    />
  );

  return { panelRef, closeFile, confirmation };
}
