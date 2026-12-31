import { AlertDialog } from "@base-ui/react/alert-dialog";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";

import { intent } from "./surface-theme.ts";
import type { Tint } from "./surface-theme.ts";
import { text } from "./styles/text.stylex.ts";
import { role } from "./styles/vars.stylex.ts";
import { Button } from "./button.tsx";
import { CheckboxField } from "./checkbox.tsx";
import { Dialog } from "./dialog.tsx";

const styles = create({
  text: {
    margin: 0,
    color: role.contentSecondary,
  },
});

export const createConfirmHandle = AlertDialog.createHandle;

export type ConfirmHandle<Payload> = AlertDialog.Handle<Payload>;

interface ConfirmContent {
  readonly title: string;
  readonly description: ReactNode;
  readonly confirmLabel: string;
  readonly onConfirm: () => void;
  readonly rescue?: { readonly label: string; readonly onClick: () => void };
  readonly onDontAskAgain?: () => void;
}

function ConfirmActions({
  cancelRef,
  pending,
  confirmLabel,
  onConfirm,
  rescue,
  onDontAskAgain,
}: Pick<ConfirmContent, "confirmLabel" | "onConfirm" | "rescue"> & {
  readonly cancelRef: RefObject<HTMLButtonElement | null>;
  readonly pending: boolean;
  readonly onDontAskAgain: (() => void) | undefined;
}): ReactElement {
  const [dontAskAgain, setDontAskAgain] = useState(false);

  return (
    <>
      {onDontAskAgain !== undefined && (
        <CheckboxField
          label="Don't ask again"
          checked={dontAskAgain}
          disabled={pending}
          onCheckedChange={setDontAskAgain}
        />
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
        <Button
          variant={rescue === undefined ? "solid" : "outline"}
          tone="danger"
          disabled={rescue !== undefined && pending}
          loading={rescue === undefined && pending}
          onClick={() => {
            if (dontAskAgain) onDontAskAgain?.();
            onConfirm();
          }}
        >
          {confirmLabel}
        </Button>
        {rescue !== undefined && (
          <Button
            variant="solid"
            tone="primary"
            loading={pending}
            onClick={() => {
              if (dontAskAgain) onDontAskAgain?.();
              rescue.onClick();
            }}
          >
            {rescue.label}
          </Button>
        )}
      </Dialog.Footer>
    </>
  );
}

/**
 * Open it with `open`, or for content that depends on what is being confirmed, through a handle's
 * `openWithPayload`: Base UI keeps the payload through the exit animation, so the text never blanks
 * while the dialog closes.
 */
export function ConfirmDialog<Payload>(
  input: Pick<AlertDialog.Popup.Props, "finalFocus"> & {
    readonly pending?: boolean;
    readonly error?: string;
    readonly tint?: Tint;
    readonly onDontAskAgain?: () => void;
  } & (
      | (ConfirmContent & { readonly open: boolean; readonly onClose: () => void })
      | {
          readonly handle: ConfirmHandle<Payload>;
          readonly onClose?: () => void;
          readonly children: (payload: Payload) => ConfirmContent;
        }
    ),
): ReactElement {
  const { pending = false, error, tint, finalFocus, onClose, onDontAskAgain } = input;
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
              <ConfirmActions
                cancelRef={cancelRef}
                pending={pending}
                confirmLabel={content.confirmLabel}
                onConfirm={content.onConfirm}
                rescue={content.rescue}
                onDontAskAgain={content.onDontAskAgain ?? onDontAskAgain}
              />
            </Dialog.Popup>
          )
        );
      }}
    </AlertDialog.Root>
  );
}
