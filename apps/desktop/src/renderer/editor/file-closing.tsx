import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { toast } from "@nyte-ai/ui/toast";
import { useRef } from "react";
import type { RefObject } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { EDITOR_SLOT } from "../workbench/model.ts";
import type { WorkbenchTabId, WorkbenchViewKey } from "../workbench/model.ts";
import type { FileEditorHandle } from "./file-editor.tsx";
import { fileActions } from "./file-store.ts";
import type { FileTab } from "./file-store.ts";

export function useFileClosing({
  viewKey,
  pendingFile,
  editors,
}: {
  readonly viewKey: WorkbenchViewKey;
  readonly pendingFile: FileTab | undefined;
  readonly editors: RefObject<Map<string, FileEditorHandle>>;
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

  const save = async (file: FileTab): Promise<void> => {
    if ((await editors.current.get(file.id)?.save()) === true) return;
    fileActions.cancelClose(viewKey);
    fileActions.open(viewKey, { path: file.path });
  };

  const confirmation = (
    <ConfirmDialog
      open={pendingFile !== undefined}
      pending={pendingFile?.saving === true}
      finalFocus={restoreFileFocus}
      title="Save Changes"
      description={
        <span aria-live="polite">{`Your changes to ${pendingFile?.displayPath ?? "this file"} will be lost if you don't save them.`}</span>
      }
      confirmLabel="Discard Changes"
      rescue={{
        label: "Save",
        onClick: () => {
          closeOrigin.current = undefined;
          if (pendingFile !== undefined) void save(pendingFile);
        },
      }}
      onClose={() => {
        closeOrigin.current = pendingFile?.id;
        fileActions.cancelClose(viewKey);
      }}
      onConfirm={() => {
        closeOrigin.current = undefined;

        if (pendingFile === undefined) return;
        void editors.current
          .get(pendingFile.id)
          ?.discard()
          .catch((cause: unknown) =>
            toast.add({
              type: "error",
              title: `Couldn't discard ${pendingFile.displayPath}`,
              description: errorMessage(cause),
            }),
          );
      }}
    />
  );

  return { panelRef, closeFile, confirmation };
}
