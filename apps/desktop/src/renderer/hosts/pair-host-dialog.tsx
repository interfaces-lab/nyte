import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Input } from "@nyte-ai/ui/input";
import { Loader } from "@nyte-ai/ui/loader";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { ReactElement } from "react";
import type { HostsBridge, PairingStep } from "../../shared/hosts-contract.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { hostStyles as styles } from "./hosts.stylex.ts";
import { showHost } from "./show-host.ts";

export function PairHostDialog({
  bridge,
  onClose,
}: {
  readonly bridge: HostsBridge;
  readonly onClose: () => void;
}): ReactElement {
  const id = useId();
  const [link, setLink] = useState("");
  const [step, setStep] = useState<PairingStep>();
  const [failure, setFailure] = useState<string>();

  useMountEffect(() => {
    const stop = bridge.onPairing(setStep);

    return () => {
      stop();
      bridge.cancelPairing();
    };
  });

  const pair = useMutation({
    mutationFn: (text: string) => bridge.pair(text),
    onSuccess: (end) => {
      setStep(undefined);
      if (end.kind === "failed") setFailure(end.message);
      if (end.kind !== "paired") return;
      onClose();
      showHost(end.host.id, end.host.name);
    },
    onError: (cause) => setFailure(cause.message),
  });

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Popup aria-busy={pair.isPending}>
        <Dialog.Header>
          <Dialog.Title>Pair with a Host</Dialog.Title>
          <Dialog.Description>
            On the other computer, open Settings, choose Nyte Server, then Pair Device, and copy the
            link.
          </Dialog.Description>
        </Dialog.Header>
        <form
          noValidate
          {...props(styles.form)}
          onSubmit={(event) => {
            event.preventDefault();
            if (pair.isPending) return;
            setFailure(undefined);
            pair.mutate(link.trim());
          }}
        >
          {step?.kind === "code" ? (
            <div role="status" {...props(styles.field)}>
              <span {...props(text.base, styles.label)}>
                Confirm this code on {step.host} to finish pairing.
              </span>
              <span {...props(text.xl, styles.code)}>{step.code}</span>
            </div>
          ) : (
            <div {...props(styles.field)}>
              <label htmlFor={`${id}-link`} {...props(text.base, styles.label)}>
                Pairing Link
              </label>
              <Input
                id={`${id}-link`}
                variant="quiet"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                placeholder="nyte://pair?…"
                value={link}
                disabled={pair.isPending}
                onValueChange={setLink}
              />
            </div>
          )}
          {step?.kind === "asking" && (
            <div role="status" {...props(text.base, styles.waiting)}>
              <Loader />
              Asking {step.host}…
            </div>
          )}
          {failure !== undefined && (
            <p role="alert" {...props(text.base, intent.danger, styles.error)}>
              {failure}
            </p>
          )}
          <Dialog.Footer>
            <Dialog.Close render={<Button>Cancel</Button>} />
            <Button
              type="submit"
              variant="solid"
              tone="primary"
              loading={pair.isPending}
              disabled={link.trim() === ""}
            >
              Pair
            </Button>
          </Dialog.Footer>
        </form>
      </Dialog.Popup>
    </Dialog.Root>
  );
}
