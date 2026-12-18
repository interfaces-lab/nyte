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

/** Makes a handle that opens a `ConfirmDialog` for one item, with `openWithPayload(item)`. */
export const createConfirmHandle = AlertDialog.createHandle;

/** Opens and closes a `ConfirmDialog` from outside it, carrying the item being confirmed. */
export type ConfirmHandle<Payload> = AlertDialog.Handle<Payload>;

interface ConfirmContent {
  readonly title: string;
  readonly description: ReactNode;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
}

/**
 * Asks before a destructive action. Open it with `open`, or for content that depends on what is
 * being confirmed, through a handle's `openWithPayload`: Base UI keeps the payload through the
 * exit animation, so the text never blanks while the dialog closes.
 */
export function ConfirmDialog<Payload>(
  input: Pick<AlertDialog.Popup.Props, "finalFocus"> & {
    readonly pending?: boolean;
    readonly error?: string;
    readonly tint?: Tint;
  } & (
      | (ConfirmContent & { readonly open: boolean; readonly onClose: () => void })
      | {
          readonly handle: ConfirmHandle<Payload>;
          readonly onClose?: () => void;
          readonly children: (payload: Payload) => ConfirmContent;
        }
    ),
): ReactElement {
  const { pending = false, error, tint, finalFocus, onClose } = input;
  const cancelRef = useRef<HTMLButtonElement>(null);

  return (
    <AlertDialog.Root
      open={"open" in input ? input.open : undefined}
      handle={"handle" in input ? input.handle : undefined}
      onOpenChange={(nextOpen, eventDetails) => {
        if (nextOpen) return;

        if (pending && eventDetails.reason !== "imperative-action") eventDetails.cancel();
        else onClose?.();
      }}
    >
      {({ payload }) => {
        const content =
          "children" in input ? payload !== undefined && input.children(payload) : input;

        return (
          content && (
            <Dialog.Popup
              tint={tint}
              initialFocus={cancelRef}
              finalFocus={finalFocus}
              aria-busy={pending}
            >
              <Dialog.Header>
                <Dialog.Title>{content.title}</Dialog.Title>
                <Dialog.Description>{content.description}</Dialog.Description>
              </Dialog.Header>
              {error !== undefined && (
                <p role="alert" {...props(text.base, intent.danger, styles.text)}>
                  {error}
                </p>
              )}
              <Dialog.Footer>
                <Dialog.Close
                  ref={cancelRef}
                  render={
                    <Button variant="outline" disabled={pending} focusableWhenDisabled>
                      Cancel
                    </Button>
                  }
                />
                <Button variant="solid" tone="danger" loading={pending} onClick={content.onConfirm}>
                  {content.confirmLabel}
                </Button>
              </Dialog.Footer>
            </Dialog.Popup>
          )
        );
      }}
    </AlertDialog.Root>
  );
}
