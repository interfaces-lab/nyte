import { create, props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { connectionProblem, hostAddress } from "../contract/connection.ts";
import { saveAddress } from "./connection.ts";
import { webBridge } from "./install.ts";
import { WebPage } from "./web-page.tsx";

const styles = create({
  form: { display: "flex", flexDirection: "column", gap: space.s4 },
  field: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
  },
  label: { fontWeight: type.weightMedium },
  error: { margin: 0 },
});

interface ConnectScreenProps {
  readonly initial?: string;
  readonly failure?: string;
  readonly onConnected: (address: string) => void;
}

export function ConnectScreen({
  initial,
  failure: initialFailure,
  onConnected,
}: ConnectScreenProps): ReactElement {
  const errorId = useId();
  const connecting = useRef(false);
  const [entered, setEntered] = useState(initial ?? "");
  const [failure, setFailure] = useState(initialFailure);
  const [pending, setPending] = useState(false);

  const connect = async (): Promise<void> => {
    if (connecting.current) return;
    const address = hostAddress(entered);

    if (address === undefined) {
      setFailure("Enter the host's address, like https://my-mac.tailnet.ts.net.");

      return;
    }

    setFailure(undefined);
    connecting.current = true;
    setPending(true);

    const failed = await webBridge.connect(address).then(
      () => undefined,
      (cause: unknown) => connectionProblem(cause).message,
    );

    if (failed !== undefined) {
      setFailure(failed);
      connecting.current = false;
      setPending(false);

      return;
    }

    saveAddress(address);
    onConnected(address);
  };

  return (
    <WebPage title="Connect to a Desktop" busy={pending}>
      <form
        {...props(styles.form)}
        onSubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
      >
        <label {...props(text.base, styles.field)}>
          <span {...props(styles.label)}>Address</span>
          <Input
            type="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://<name>.ts.net"
            value={entered}
            readOnly={pending}
            aria-invalid={failure !== undefined}
            aria-describedby={failure !== undefined ? errorId : undefined}
            onValueChange={setEntered}
          />
        </label>
        {failure !== undefined && (
          <p id={errorId} role="alert" {...props(text.sm, intent.danger, styles.error)}>
            {failure}
          </p>
        )}
        <Button type="submit" variant="solid" tone="primary" loading={pending}>
          Connect
        </Button>
      </form>
    </WebPage>
  );
}
