import { AlertDialog } from "@base-ui/react/alert-dialog";
import { create, props } from "@stylexjs/stylex";
import { useRef } from "react";
import type { ReactElement, ReactNode } from "react";

import { intent } from "./surface-theme.ts";
import type { Tint } from "./surface-theme.ts";
import { text } from "./styles/text.stylex.ts";
import { role } from "./styles/vars.stylex.ts";
import { Button } from "./button.tsx";
import { Dialog } from "./dialog.tsx";

const styles = create({
  text: {
    margin: 0,
    color: role.contentSecondary,
  },
});

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  pendingLabel,
  pending = false,
  error,
  finalFocus,
  tint,
  onOpenChange,
  onConfirm,
}: Required<Pick<AlertDialog.Root.Props, "open" | "onOpenChange">> &
  Pick<AlertDialog.Popup.Props, "finalFocus"> & {
    readonly title: string;
    readonly description: ReactNode;
    readonly confirmLabel: string;
    readonly pendingLabel?: string;
    readonly pending?: boolean;
    readonly error?: string;
    readonly tint?: Tint;
    readonly onConfirm: () => void;
  }): ReactElement {
  const cancelRef = useRef<HTMLButtonElement>(null);

  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(nextOpen, eventDetails) => {
        if (nextOpen) return;

        if (pending) {
          eventDetails.cancel();

          return;
        }

        onOpenChange(false, eventDetails);
      }}
    >
      <Dialog.Popup
        tint={tint}
        initialFocus={cancelRef}
        finalFocus={finalFocus}
        aria-busy={pending}
      >
        <Dialog.Header>
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Description>{description}</Dialog.Description>
        </Dialog.Header>
        {error !== undefined && (
          <p role="alert" {...props(text.base, intent.danger, styles.text)}>
            {error}
          </p>
        )}
        {pending && pendingLabel !== undefined && (
          <p role="status" {...props(text.base, styles.text)}>
            {pendingLabel}
          </p>
        )}
        <Dialog.Footer>
          <Dialog.Close
            ref={cancelRef}
            render={
              <Button variant="outline" loading={pending}>
                Cancel
              </Button>
            }
          />
          <Button variant="solid" tone="danger" loading={pending} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </Dialog.Footer>
      </Dialog.Popup>
    </AlertDialog.Root>
  );
}
