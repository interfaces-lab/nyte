import { useQueryClient } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import type { ConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { removeForGood } from "./explorer-operations.ts";
import type { DeleteTarget } from "./explorer-operations.ts";

export function DeleteConfirmation({
  handle,
}: {
  readonly handle: ConfirmHandle<DeleteTarget>;
}): ReactElement {
  const queryClient = useQueryClient();

  return (
    <ConfirmDialog handle={handle}>
      {(target) => ({
        title: `Delete ${target.name}?`,
        description: "This workspace can't hold deleted files for undo, so it's deleted for good.",
        confirmLabel: "Delete",
        onConfirm: () => {
          handle.close();
          void removeForGood(queryClient, target.workspace, target.path);
        },
      })}
    </ConfirmDialog>
  );
}
