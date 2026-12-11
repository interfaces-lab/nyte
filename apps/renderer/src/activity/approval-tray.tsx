import { create, props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactElement } from "react";
import type { ActivityAction, ActivityRecord, IdChat, Params } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { Tray } from "./tray.tsx";

export type ActivityActInput = Readonly<Params<"activity.act">>;

export interface ActivityOrigin {
  readonly id: IdChat;
  readonly title: string;
}

const DEFAULT_APPROVAL_ACTIONS: readonly ActivityAction[] = [
  { id: "allow", label: "Allow" },
  { id: "deny", label: "Deny" },
];

const DENY_ACTION_IDS = new Set(["deny", "decline", "reject", "cancel", "skip", "no"]);

const styles = create({
  title: { margin: 0, color: role.contentPrimary, fontWeight: type.weightMedium },
  detail: {
    margin: 0,
    maxHeight: 160,
    overflow: "auto",
    paddingBlock: space.s1_5,
    paddingInline: space.s2,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeQuaternary,
    borderRadius: radius.control,
    backgroundColor: role.bgBase,
    color: role.contentPrimary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  form: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    minWidth: 0,
  },
  input: {
    flex: 1,
    minWidth: 0,
  },
});

const NEXT = new Set(["ArrowRight", "ArrowDown"]);
const PREVIOUS = new Set(["ArrowLeft", "ArrowUp"]);

function moveFocus(event: KeyboardEvent<HTMLDivElement>): void {
  const step = NEXT.has(event.key) ? 1 : PREVIOUS.has(event.key) ? -1 : 0;

  if (step === 0) return;
  const buttons = [...event.currentTarget.querySelectorAll("button")];
  const active = document.activeElement;
  const current = active instanceof HTMLButtonElement ? buttons.indexOf(active) : -1;

  const next =
    current === -1 ? buttons.at(step > 0 ? 0 : -1) : buttons.at((current + step) % buttons.length);

  if (next === undefined) return;
  event.preventDefault();
  next.focus();
}

function takeFocus(card: HTMLDivElement | null): void {
  card?.focus();
}

function denyActionFor(actions: readonly ActivityAction[]): ActivityAction | undefined {
  const named = actions.find((action) => DENY_ACTION_IDS.has(action.id.toLowerCase()));

  if (named !== undefined) return named;

  return actions.length > 1 ? actions.at(-1) : undefined;
}

function errorMessage(cause: unknown): string {
  if (cause instanceof Error && cause.message.length > 0) return cause.message;

  return typeof cause === "string" && cause.length > 0 ? cause : "Action failed";
}

function fallbackTitle(record: ActivityRecord): string {
  if (record.title !== undefined && record.title.trim() !== "") return record.title;
  if (record.kind === "auth") return "Authentication required";
  if (record.kind === "permission") return "Permission required";

  return "Action needed";
}

export function ApprovalCard({
  record,
  origin,
  disabled = false,
  onAct,
}: {
  readonly record: ActivityRecord;
  readonly origin?: ActivityOrigin;
  readonly disabled?: boolean;
  readonly onAct: (input: ActivityActInput) => Promise<void>;
}): ReactElement {
  const id = useId();
  const [pendingAction, setPendingAction] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [settled, setSettled] = useState(false);
  const [error, setError] = useState<string>();
  const [value, setValue] = useState("");

  const explicitActions = record.actions ?? [];
  const hasExplicitActions = explicitActions.length > 0;
  const usesTextFallback = !hasExplicitActions && record.kind !== "permission";
  const actions: readonly ActivityAction[] = hasExplicitActions
    ? explicitActions
    : usesTextFallback
      ? []
      : DEFAULT_APPROVAL_ACTIONS;
  const denyAction = denyActionFor(actions);
  const title = fallbackTitle(record);
  const detail = record.msg?.trim() ?? "";
  const blocked = disabled || pendingAction !== undefined || submitting || settled;

  const trigger = async (actionId: string): Promise<void> => {
    if (blocked) return;
    setPendingAction(actionId);
    setError(undefined);

    try {
      await onAct({ id: record.id, action: actionId });
      setSettled(true);
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    }

    setPendingAction(undefined);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (blocked || value.trim() === "") return;
    setSubmitting(true);
    setError(undefined);

    try {
      await onAct({ id: record.id, text: value });
      setValue("");
      setSettled(true);
    } catch (cause: unknown) {
      setError(errorMessage(cause));
    }

    setSubmitting(false);
  };

  return (
    <Tray.Card
      onKeyDown={(event) => {
        if (event.key !== "Escape") {
          moveFocus(event);

          return;
        }

        if (event.defaultPrevented || blocked || denyAction === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        void trigger(denyAction.id);
      }}
      role="group"
      tabIndex={-1}
      ref={takeFocus}
      aria-labelledby={`${id}-title`}
      aria-describedby={detail === "" ? undefined : `${id}-detail`}
      data-part={record.kind === "auth" ? "ask/auth" : "ask/approval"}
      data-testid="activity-card"
      data-record-id={record.id}
      xstyle={focus.ringInset}
    >
      <h2 id={`${id}-title`} {...props(text.base, styles.title)}>
        {title}
      </h2>
      {origin !== undefined && <Tray.Status>Asked by {origin.title}</Tray.Status>}
      {detail !== "" && (
        <pre id={`${id}-detail`} {...props(text.code, styles.detail)}>
          {detail}
        </pre>
      )}
      {usesTextFallback ? (
        <form onSubmit={(event) => void handleSubmit(event)} {...props(styles.form)}>
          <Input
            type="text"
            size="sm"
            value={value}
            disabled={blocked}
            aria-label={title}
            placeholder="Enter response…"
            xstyle={styles.input}
            data-testid="activity-text-input"
            onValueChange={setValue}
          />
          <Button
            type="submit"
            size="sm"
            variant="solid"
            disabled={blocked || value.trim() === ""}
            loading={submitting}
            data-testid="activity-submit"
          >
            Send
          </Button>
        </form>
      ) : (
        <Tray.Actions>
          {actions.map((action, index) => (
            <Button
              key={action.id}
              size="sm"
              type="button"
              variant={index === 0 ? "solid" : "outline"}
              aria-keyshortcuts={action.id === denyAction?.id ? "Escape" : undefined}
              disabled={blocked}
              loading={pendingAction === action.id}
              data-testid="activity-action"
              data-action-id={action.id}
              onClick={() => void trigger(action.id)}
            >
              {action.label}
            </Button>
          ))}
        </Tray.Actions>
      )}
      {(pendingAction !== undefined || submitting) && (
        <Tray.Status role="status">Sending your answer…</Tray.Status>
      )}
      {error !== undefined && (
        <Tray.Status role="alert" data-testid="activity-error">
          {error}
        </Tray.Status>
      )}
    </Tray.Card>
  );
}

export function ApprovalTray({
  record,
  origin,
  disabled = false,
  viewport,
  onAct,
}: {
  readonly record: ActivityRecord | undefined;
  readonly origin?: ActivityOrigin;
  readonly disabled?: boolean;
  readonly viewport?: HTMLElement | null;
  readonly onAct: (input: ActivityActInput) => Promise<void>;
}): ReactElement {
  return (
    <Tray
      open={record !== undefined}
      label={record?.kind === "auth" ? "Authentication" : "Approval"}
      viewport={viewport}
    >
      {record !== undefined && (
        <ApprovalCard
          key={record.id}
          record={record}
          origin={origin}
          disabled={disabled}
          onAct={onAct}
        />
      )}
    </Tray>
  );
}
