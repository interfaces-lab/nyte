import { ConfirmDialog } from "@nyte-ai/ui/alert-dialog";
import { useSyncExternalStore } from "react";
import type { ReactElement, RefObject } from "react";
import {
  confirmTerminalClose,
  dismissTerminalClose,
  pendingTerminalClose,
} from "./terminal-close.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";

export function TerminalCloseDialog({
  viewKey,
  finalFocus,
  onClosed,
}: {
  readonly viewKey: WorkbenchViewKey;
  readonly finalFocus: RefObject<HTMLButtonElement | null>;
  readonly onClosed?: () => void;
}): ReactElement {
  const pending = useSyncExternalStore(pendingTerminalClose.subscribe, pendingTerminalClose.read);
  const terminalClose = pending.kind !== "closed" && pending.view === viewKey ? pending : undefined;

  return (
    <ConfirmDialog
      open={terminalClose !== undefined}
      pending={terminalClose?.kind === "closing"}
      error={terminalClose?.kind === "confirming" ? terminalClose.error : undefined}
      finalFocus={finalFocus}
      title="Close this terminal?"
      description="This ends this shell session and any processes running in it."
      confirmLabel="Close Terminal"
      onClose={dismissTerminalClose}
      onConfirm={() => {
        void confirmTerminalClose().then((closed) => {
          if (closed) onClosed?.();
        });
      }}
    />
  );
}
