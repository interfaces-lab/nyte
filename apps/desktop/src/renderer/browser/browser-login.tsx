import { create, props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { FormEvent, ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Input } from "@nyte-ai/ui/input";
import { PasswordField } from "@nyte-ai/ui/password-field";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { browserBridge } from "./browser-bridge.ts";
import { dismissLogin } from "./browser-surfaces.ts";

const styles = create({
  popup: { width: 380 },
  form: { display: "flex", flexDirection: "column", gap: space.s2_5 },
  host: {
    overflowWrap: "anywhere",
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontFamily: type.fontMono,
  },
  field: { display: "flex", flexDirection: "column", gap: space.s1 },
  label: { color: role.contentSecondary, fontSize: type.fontSm, lineHeight: type.leadingSm },
});

interface LoginDialogProps {
  readonly surface: string;
  readonly host: string;
  readonly realm: string;
}

/**
 * Asks for a username and password when a page in the Browser tab needs HTTP sign-in. Submitting
 * sends the credentials to the page, and cancelling or closing the dialog declines.
 */
export function LoginDialog({ surface, host, realm }: LoginDialogProps): ReactElement {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const passwordId = useId();

  const answer = (
    credentials: { readonly username: string; readonly password: string } | undefined,
  ): void => {
    void browserBridge()
      ?.login(credentials === undefined ? { surface } : { surface, credentials })
      .catch(() => undefined);
    dismissLogin(surface);
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    answer({ username, password });
  };

  return (
    <Dialog.Root defaultOpen onOpenChange={(open) => !open && answer(undefined)}>
      <Dialog.Popup xstyle={styles.popup}>
        <Dialog.Title>Sign in</Dialog.Title>
        <Dialog.Description>
          <span {...props(styles.host)}>{host}</span>
          {realm === ""
            ? " asks for a username and password."
            : ` asks for a username and password for “${realm}”.`}
        </Dialog.Description>
        <form {...props(styles.form)} onSubmit={submit}>
          <label {...props(styles.field)}>
            <span {...props(styles.label)}>Username</span>
            <Input
              autoFocus
              type="text"
              autoComplete="username"
              spellCheck={false}
              value={username}
              onValueChange={setUsername}
            />
          </label>
          <div {...props(styles.field)}>
            <label htmlFor={passwordId} {...props(styles.label)}>
              Password
            </label>
            <PasswordField
              id={passwordId}
              autoComplete="current-password"
              value={password}
              onValueChange={setPassword}
            />
          </div>
          <Dialog.Footer>
            <Button type="button" onClick={() => answer(undefined)}>
              Cancel
            </Button>
            <Button type="submit" variant="solid" tone="primary">
              Sign In
            </Button>
          </Dialog.Footer>
        </form>
      </Dialog.Popup>
    </Dialog.Root>
  );
}
