import { create, props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { ActivityRecord } from "@nyte-ai/sdk/server";
import { Button, ButtonLink } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nyte-ai/ui/select";
import { Toggle } from "@nyte-ai/ui/toggle";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { getShellBridge } from "../lib/shell-bridge.ts";
import type { ActivityActInput, ActivityOrigin } from "./approval-tray.tsx";
import { Tray } from "./tray.tsx";
import { parseSecretRecord, useDismissSecret, useSaveSecret } from "./secrets-state.ts";
import type { SecretDays, SecretRequest } from "./secrets-state.ts";

const LIFETIMES: readonly { readonly days: SecretDays; readonly label: string }[] = [
  { days: 1, label: "Delete after 24 hours" },
  { days: 3, label: "Delete after 3 days" },
  { days: 7, label: "Delete after 7 days" },
  { days: 30, label: "Delete after 30 days" },
  { days: null, label: "Never delete" },
];

const styles = create({
  group: { display: "flex", flexDirection: "column", gap: space.s1 },
  heading: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: space.s2,
    rowGap: space.s1,
  },
  page: { marginInlineStart: "auto" },
  title: {
    display: "flex",
    flex: "1 1 auto",
    alignItems: "center",
    gap: space.s1_5,
    minWidth: 0,
    margin: 0,
    color: role.contentPrimary,
    fontWeight: type.weightSemibold,
  },
  glyph: { display: "inline-flex", color: role.contentTertiary },
  lifetime: { display: "inline-flex", alignItems: "center", gap: space.s1_5 },
  caution: { display: "inline-flex", color: role.contentTertiary },
});

function LifetimeLabel({ days }: { readonly days: SecretDays }): ReactElement {
  const label = LIFETIMES.find((option) => option.days === days)?.label ?? "";

  return (
    <span {...props(styles.lifetime)}>
      {label}
      {days === null && (
        <span {...props(styles.caution)}>
          <Icon name="warning" size="sm" />
        </span>
      )}
    </span>
  );
}

export function SecretCard({
  target,
  disabled = false,
  onAct,
  onDismiss,
}: {
  readonly target: SecretRequest;
  readonly disabled?: boolean;
  readonly onAct: (input: ActivityActInput) => Promise<void>;
  readonly onDismiss?: (recordId: string) => void;
}): ReactElement {
  const id = useId();
  const saveSecret = useSaveSecret(onAct);
  const dismiss = useDismissSecret(onAct, onDismiss);
  const request = target.request;
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [missing, setMissing] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [days, setDays] = useState<SecretDays>(1);
  const blocked = disabled || saveSecret.isPending || saveSecret.isSuccess || dismiss.isPending;
  const error = saveSecret.error ?? dismiss.error;
  const page = request.url === null ? null : URL.parse(request.url);

  const save = (): void => {
    if (blocked) return;

    if (value.trim() === "") {
      setMissing(true);
      input.current?.focus();

      return;
    }

    saveSecret.mutate({ target, value, days });
  };

  return (
    <Tray.Card
      role="group"
      aria-labelledby={`${id}-title`}
      data-part="ask/secret"
      data-testid="activity-card"
      data-record-id={request.id}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || blocked) return;
        event.preventDefault();
        event.stopPropagation();
        dismiss.mutate(target);
      }}
    >
      <div {...props(styles.group)}>
        <div {...props(styles.heading)}>
          <h2 id={`${id}-title`} {...props(text.base, styles.title)}>
            <span {...props(styles.glyph)}>
              <Icon name="key" size="sm" />
            </span>
            {request.label}
          </h2>
          {page !== null && (
            <ButtonLink
              href={page.href}
              target="_blank"
              rel="noreferrer"
              size="xs"
              icon="globe"
              xstyle={styles.page}
              onClick={(event) => {
                event.preventDefault();
                void getShellBridge().openExternal(page.href);
              }}
            >
              Open {page.host}
            </ButtonLink>
          )}
        </div>
        {request.reason !== "" && <Tray.Status id={`${id}-reason`}>{request.reason}</Tray.Status>}
        {target.origin !== undefined && <Tray.Status>Asked by {target.origin.title}</Tray.Status>}
      </div>
      <InputGroup state={missing ? "invalid" : undefined}>
        <Input
          ref={input}
          autoFocus
          aria-labelledby={`${id}-title`}
          aria-describedby={`${missing ? `${id}-missing ` : ""}${request.reason !== "" ? `${id}-reason ` : ""}${id}-note`}
          aria-invalid={missing}
          type={revealed ? "text" : "password"}
          placeholder="Paste it here"
          value={value}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          data-1p-ignore
          data-lpignore="true"
          data-bwignore
          data-testid="activity-text-input"
          disabled={blocked}
          onValueChange={(next) => {
            setValue(next);
            setMissing(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            save();
          }}
        />
        <Toggle
          iconOnly
          size="sm"
          icon="eye"
          aria-label={`Show ${request.label}`}
          pressed={revealed}
          disabled={blocked}
          onPressedChange={setRevealed}
        />
      </InputGroup>
      <div {...props(styles.group)}>
        {missing && (
          <Tray.Status id={`${id}-missing`} role="alert">
            Paste the {request.label} first.
          </Tray.Status>
        )}
        <Tray.Status id={`${id}-note`}>
          Saved to a private file only the agent's commands can read.
        </Tray.Status>
      </div>
      <Tray.Actions
        start={
          <Select
            items={LIFETIMES.map((option) => ({ value: option.days, label: option.label }))}
            value={days}
            onValueChange={(next) => {
              const picked = LIFETIMES.find((option) => option.days === next);

              if (picked !== undefined) setDays(picked.days);
            }}
          >
            <SelectTrigger aria-label="Delete after" disabled={blocked}>
              <SelectValue>{() => <LifetimeLabel days={days} />}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {LIFETIMES.map((option) => (
                <SelectItem key={option.label} value={option.days} label={option.label}>
                  <LifetimeLabel days={option.days} />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      >
        <Button
          aria-keyshortcuts="Escape"
          disabled={blocked}
          onClick={() => dismiss.mutate(target)}
        >
          Decline
        </Button>
        <Button
          variant="solid"
          loading={saveSecret.isPending}
          disabled={blocked}
          data-testid="activity-submit"
          onClick={save}
        >
          Save
        </Button>
      </Tray.Actions>
      {error !== null && (
        <Tray.Status role="alert" data-testid="activity-error">
          {error.message}
        </Tray.Status>
      )}
    </Tray.Card>
  );
}

export function SecretTray({
  record,
  origin,
  disabled = false,
  viewport,
  onAct,
  onDismiss,
}: {
  readonly record: ActivityRecord | undefined;
  readonly origin?: ActivityOrigin;
  readonly disabled?: boolean;
  readonly viewport?: HTMLElement | null;
  readonly onAct: (input: ActivityActInput) => Promise<void>;
  readonly onDismiss?: (recordId: string) => void;
}): ReactElement {
  const target = record === undefined ? undefined : parseSecretRecord(record, origin);

  return (
    <Tray open={target !== undefined} label="Secret" viewport={viewport}>
      {target !== undefined && (
        <SecretCard
          key={target.request.id}
          target={target}
          disabled={disabled}
          onAct={onAct}
          onDismiss={onDismiss}
        />
      )}
    </Tray>
  );
}

export { SecretTray as SecretsTray };
