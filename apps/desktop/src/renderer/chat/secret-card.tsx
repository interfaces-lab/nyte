import type { ActivityRecord, Params } from "@nyte-ai/sdk/server";
import { Button, ButtonLink } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nyte-ai/ui/select";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { Toggle } from "@nyte-ai/ui/toggle";
import { props } from "@stylexjs/stylex";
import { useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { TrayActions, TrayCard, TrayStatus, TraySurface } from "../shared/tray-surface.tsx";
import { AskedBy } from "./ask-origin.tsx";
import { secretCardStyles } from "./secret-card.stylex.ts";
import type { AskOrigin } from "./ask-origin.tsx";

type SecretDays = 1 | 3 | 7 | 30 | null;

const LIFETIMES: readonly { readonly days: SecretDays; readonly label: string }[] = [
  { days: 1, label: "Delete after 24 hours" },
  { days: 3, label: "Delete after 3 days" },
  { days: 7, label: "Delete after 7 days" },
  { days: 30, label: "Delete after 30 days" },
  { days: null, label: "Never delete" },
];

type SecretSubmission =
  | { readonly kind: "idle" }
  | { readonly kind: "saving" }
  | { readonly kind: "declining" }
  | { readonly kind: "saved" }
  | { readonly kind: "failed"; readonly message: string };

function LifetimeLabel({ days }: { readonly days: SecretDays }): ReactElement {
  const label = LIFETIMES.find((option) => option.days === days)?.label ?? "";

  return (
    <span {...props(secretCardStyles.lifetime)}>
      {label}
      {days === null && (
        <span {...props(secretCardStyles.caution)}>
          <Icon name="warning" size="sm" />
        </span>
      )}
    </span>
  );
}

export interface SecretCardProps {
  readonly record: ActivityRecord;
  /** The subagent that asked, when it wasn't the chat itself. */
  readonly origin?: AskOrigin;
  readonly disabled?: boolean;
  readonly onAct: (params: Params<"activity.act">) => Promise<void>;
}

export function SecretCard({
  record,
  origin,
  disabled = false,
  onAct,
}: SecretCardProps): ReactElement {
  const id = useId();
  const label = record.title?.trim() || "Secret";
  const reason = record.msg?.trim() ?? "";
  const page = record.url === undefined ? null : URL.parse(record.url);
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [missing, setMissing] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [days, setDays] = useState<SecretDays>(1);
  const [submission, setSubmission] = useState<SecretSubmission>({ kind: "idle" });

  const blocked =
    disabled ||
    submission.kind === "saving" ||
    submission.kind === "declining" ||
    submission.kind === "saved";

  const handleSave = async (): Promise<void> => {
    if (value.trim() === "") {
      setMissing(true);
      inputRef.current?.focus();
      return;
    }

    setSubmission({ kind: "saving" });
    try {
      await onAct({
        id: record.id,
        text: value,
        ...(days === null ? {} : { days }),
      });
      setSubmission({ kind: "saved" });
    } catch (cause: unknown) {
      setSubmission({
        kind: "failed",
        message: cause instanceof Error ? cause.message : "Couldn't save secret.",
      });
    }
  };

  const handleDecline = async (): Promise<void> => {
    setSubmission({ kind: "declining" });
    const declineAction = record.actions?.[0];
    const params: Params<"activity.act"> =
      declineAction !== undefined
        ? { id: record.id, action: declineAction.id }
        : { id: record.id, dismiss: true };

    try {
      await onAct(params);
      setSubmission({ kind: "saved" });
    } catch (cause: unknown) {
      setSubmission({
        kind: "failed",
        message: cause instanceof Error ? cause.message : "Couldn't dismiss secret request.",
      });
    }
  };

  return (
    <TraySurface label="Secret">
      <TrayCard
        role="group"
        aria-labelledby={`${id}-title`}
        data-part="ask/secret"
        data-testid="activity-card"
        data-record-id={record.id}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || blocked) return;
          event.preventDefault();
          event.stopPropagation();
          void handleDecline();
        }}
      >
        <div {...props(secretCardStyles.group)}>
          <div {...props(secretCardStyles.heading)}>
            <h2 id={`${id}-title`} {...props(text.base, secretCardStyles.title)}>
              <span {...props(secretCardStyles.glyph)}>
                <Icon name="key" size="sm" />
              </span>
              {label}
            </h2>
            {page !== null && (
              <ButtonLink
                href={page.href}
                target="_blank"
                rel="noreferrer"
                size="xs"
                icon="globe"
                xstyle={secretCardStyles.page}
                onClick={(event) => {
                  event.preventDefault();
                  void getShellBridge().openExternal(page.href);
                }}
              >
                Open {page.host}
              </ButtonLink>
            )}
          </div>
          {reason !== "" && <TrayStatus id={`${id}-reason`}>{reason}</TrayStatus>}
          {origin !== undefined && (
            <TrayStatus>
              <AskedBy origin={origin} />
            </TrayStatus>
          )}
        </div>
        <InputGroup variant="lifted" state={missing ? "invalid" : undefined}>
          <Input
            ref={inputRef}
            aria-labelledby={`${id}-title`}
            aria-describedby={`${missing ? `${id}-missing ` : ""}${reason !== "" ? `${id}-reason ` : ""}${id}-note`}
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
              void handleSave();
            }}
          />
          <Toggle
            iconOnly
            size="sm"
            icon="eye"
            aria-label={`Show ${label}`}
            pressed={revealed}
            disabled={blocked}
            onPressedChange={setRevealed}
          />
        </InputGroup>
        <div {...props(secretCardStyles.group)}>
          {missing && (
            <TrayStatus id={`${id}-missing`} role="alert">
              Paste the {label} first.
            </TrayStatus>
          )}
          <TrayStatus id={`${id}-note`}>
            Saved to a private file only the agent's commands can read.
          </TrayStatus>
        </div>
        <TrayActions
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
              <SelectContent align="end">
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
            onClick={() => void handleDecline()}
          >
            Decline
          </Button>
          <Button
            variant="solid"
            loading={submission.kind === "saving"}
            disabled={blocked}
            data-testid="activity-submit"
            onClick={() => void handleSave()}
          >
            Save
          </Button>
        </TrayActions>
        {submission.kind === "failed" && (
          <TrayStatus role="alert" data-testid="activity-error">
            {submission.message}
          </TrayStatus>
        )}
      </TrayCard>
    </TraySurface>
  );
}
