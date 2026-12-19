import { props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import { useCopyConfirmation } from "@nyte-ai/ui/use-copy-confirmation";
import type { ReactElement } from "react";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { Button, ButtonLink } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { Link } from "@nyte-ai/ui/link";
import { PasswordField } from "@nyte-ai/ui/password-field";
import { toast } from "@nyte-ai/ui/toast";
import { answerLogin } from "./login-attempts.ts";
import type { LoginAttemptView } from "./login-attempts.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { openExternal } from "../lib/open-external.ts";
import { signInStyles as styles } from "./sign-in.stylex.ts";
import { text } from "@nyte-ai/ui/styles/text.stylex";

type DeviceCode = NonNullable<LoginAttemptView["deviceCode"]>;
type BrowserSignIn = NonNullable<LoginAttemptView["browser"]>;
type LoginChoice = Extract<NonNullable<LoginAttemptView["asked"]>, { readonly kind: "choice" }>;
type LoginPrompt = Extract<NonNullable<LoginAttemptView["asked"]>, { readonly kind: "prompt" }>;

function linkText(url: string): string {
  if (!URL.canParse(url)) return url;
  const { host, pathname } = new URL(url);

  return pathname === "/" ? host : `${host}${pathname}`;
}

function DeviceCodePanel({ deviceCode }: { deviceCode: DeviceCode }): ReactElement {
  const { status: copyStatus, copy } = useCopyConfirmation();
  const { userCode, verificationUri, instructions } = deviceCode;

  return (
    <div {...props(styles.deviceCodePanel)}>
      <div {...props(styles.deviceCodeBox)}>
        <code aria-label="Device code" {...props(text.lg, styles.deviceCode)}>
          {userCode}
        </code>
        <span {...props(text.base, styles.deviceCodeLead)}>
          Enter this code on{" "}
          <Link
            href={verificationUri}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => {
              event.preventDefault();
              openExternal(
                verificationUri,
                `Couldn't open ${linkText(verificationUri)}. Enter the code there yourself.`,
              );
            }}
          >
            {linkText(verificationUri)}
          </Link>
        </span>
        <Button
          iconOnly
          icon={copyStatus === "copied" ? "checkmark" : "copy"}
          aria-label="Copy Sign-In Code"
          onClick={() => copy(userCode)}
        />
      </div>
      {instructions !== undefined && (
        <span {...props(text.sm, styles.deviceCodeNote)}>{instructions}</span>
      )}
      {copyStatus === "copied" && (
        <span role="status" {...props(srOnly)}>
          Sign-in code copied
        </span>
      )}
      {copyStatus === "failed" && (
        <span role="alert" {...props(text.sm, styles.deviceCodeNote)}>
          Couldn&rsquo;t copy the code. Select it and copy it yourself.
        </span>
      )}
    </div>
  );
}

function AnswerForm({
  answer,
  label = "Code or address",
  placeholder = "Paste the code or address",
  submitLabel = "Finish Sign-In",
  secret = false,
}: {
  answer: (code: string) => Promise<void>;
  label?: string;
  placeholder?: string;
  submitLabel?: string;
  secret?: boolean;
}): ReactElement {
  const [code, setCode] = useState("");

  const send = useMutation({
    mutationFn: answer,
    onError: () => toast.add({ type: "error", title: "Couldn't send that. Try again." }),
  });

  if (send.isSuccess) {
    return (
      <span role="status" {...props(text.sm, styles.deviceCodeNote)}>
        Finishing sign-in…
      </span>
    );
  }

  const fieldProps = {
    "aria-label": label,
    autoComplete: "off",
    spellCheck: false,
    placeholder,
    value: code,
    disabled: send.isPending,
    xstyle: styles.keyInput,
    onValueChange: setCode,
  };

  return (
    <form
      {...props(styles.keyRow)}
      onSubmit={(event) => {
        event.preventDefault();

        if (!send.isPending && code.trim() !== "") send.mutate(code.trim());
      }}
    >
      {secret ? (
        <PasswordField variant="code" toggleLabel="Show secret" {...fieldProps} />
      ) : (
        <Input variant="code" {...fieldProps} />
      )}
      <Button
        type="submit"
        variant="outline"
        loading={send.isPending}
        disabled={code.trim() === ""}
      >
        {submitLabel}
      </Button>
    </form>
  );
}

function ChoicePanel({ login, choice }: { login: string; choice: LoginChoice }): ReactElement {
  const title = useId();
  const send = useMutation({
    mutationFn: (option: string) => answerLogin(login, option),
    onError: () => toast.add({ type: "error", title: "Couldn't send your choice. Try again." }),
  });

  return (
    <div role="group" aria-labelledby={title} {...props(styles.deviceCodePanel)}>
      <span id={title} {...props(text.base, styles.deviceCodeNote)}>
        {choice.message ?? "Choose how to sign in"}
      </span>
      <div {...props(styles.deviceCodeRow)}>
        {choice.options.map((option) => (
          <Button
            key={option.id}
            variant="outline"
            loading={send.isPending && send.variables === option.id}
            disabled={send.isPending}
            onClick={() => send.mutate(option.id)}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

function PastePanel({ login, prompt }: { login: string; prompt: LoginPrompt }): ReactElement {
  const label = prompt.message ?? "What the sign-in asks for";

  return (
    <div {...props(styles.deviceCodePanel)}>
      {prompt.message !== undefined && (
        <span {...props(text.base, styles.deviceCodeNote)}>{prompt.message}</span>
      )}
      <AnswerForm
        label={label}
        placeholder={prompt.placeholder ?? "Paste it here"}
        submitLabel="Continue"
        secret={prompt.secret}
        answer={(value) => answerLogin(login, value)}
      />
    </div>
  );
}

function BrowserSignInPanel({
  login,
  browser,
}: {
  login: string;
  browser: BrowserSignIn;
}): ReactElement {
  const host = URL.canParse(browser.url) ? new URL(browser.url).hostname : undefined;
  const fallbackNote = `Sign in at ${host ?? "the provider's page"}, then paste the code it shows or the address it ends on.`;

  return (
    <div {...props(styles.deviceCodePanel)}>
      {browser.acceptsCode && (
        <span {...props(text.base, styles.deviceCodeNote)}>{browser.message ?? fallbackNote}</span>
      )}
      <div {...props(styles.deviceCodeRow)}>
        <ButtonLink
          href={browser.url}
          target="_blank"
          rel="noreferrer"
          variant="solid"
          tone="primary"
          onClick={(event) => {
            event.preventDefault();
            openExternal(browser.url, `Couldn't open ${host ?? "the sign-in page"}.`);
          }}
        >
          {host === undefined ? "Open Sign-In Page" : `Open ${host}`}
        </ButtonLink>
      </div>
      {browser.acceptsCode && (
        <AnswerForm
          label={browser.message ?? "Code or address"}
          placeholder={browser.placeholder ?? "Paste the code or address"}
          secret={browser.secret}
          answer={(code) => answerLogin(login, code)}
        />
      )}
      <span role="status" aria-live="polite" {...props(text.sm, styles.deviceCodeNote)}>
        {browser.acceptsCode ? undefined : "Nyte connects on its own once you sign in."}
      </span>
    </div>
  );
}

export function signInPanel(
  login: string,
  attempt: LoginAttemptView | undefined,
): ReactElement | undefined {
  if (attempt?.asked?.kind === "choice") {
    return <ChoicePanel key={attempt.asked.step} login={login} choice={attempt.asked} />;
  }

  if (attempt?.asked?.kind === "prompt") {
    return <PastePanel key={attempt.asked.step} login={login} prompt={attempt.asked} />;
  }

  if (attempt?.deviceCode !== undefined) {
    return <DeviceCodePanel deviceCode={attempt.deviceCode} />;
  }

  if (attempt?.browser !== undefined) {
    return <BrowserSignInPanel login={login} browser={attempt.browser} />;
  }

  return undefined;
}
