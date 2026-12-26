import type { ActivityRecord, Params } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactElement } from "react";
import { keyOwner } from "../lib/focus-owner.ts";
import { TrayActions, TrayCard, TrayStatus, TraySurface } from "../shared/tray-surface.tsx";
import { approvalCardStyles } from "./approval-card.stylex.ts";
import { AskedBy } from "./ask-origin.tsx";
import type { AskOrigin } from "./ask-origin.tsx";

const DENY_ACTION_IDS = new Set(["deny", "decline", "reject", "cancel", "skip", "no"]);

type ApprovalSubmission =
  | { readonly kind: "idle" }
  | { readonly kind: "pending"; readonly actionId?: string }
  | { readonly kind: "settled" }
  | { readonly kind: "failed"; readonly message: string };

const NEXT = new Set(["ArrowRight", "ArrowDown"]);

const PREVIOUS = new Set(["ArrowLeft", "ArrowUp"]);

function moveFocus(event: KeyboardEvent<HTMLDivElement>): void {
  const step = NEXT.has(event.key) ? 1 : PREVIOUS.has(event.key) ? -1 : 0;

  if (step === 0) return;
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-action-id]"),
  ];
  const active = document.activeElement;
  const current = active instanceof HTMLButtonElement ? buttons.indexOf(active) : -1;

  const next =
    current === -1 ? buttons.at(step > 0 ? 0 : -1) : buttons.at((current + step) % buttons.length);

  if (next === undefined) return;
  event.preventDefault();
  next.focus();
}

function takeFocus(card: HTMLDivElement | null): void {
  const owner = keyOwner();

  if (owner === undefined || owner.getAttribute("data-empty") === "true") card?.focus();
}

export interface ApprovalCardProps {
  readonly record: ActivityRecord;
  readonly origin?: AskOrigin;
  readonly disabled?: boolean;
  readonly onAct: (params: Params<"activity.act">) => Promise<void>;
}

export function ApprovalCard({
  record,
  origin,
  disabled = false,
  onAct,
}: ApprovalCardProps): ReactElement {
  const id = useId();
  const [value, setValue] = useState("");
  const [submission, setSubmission] = useState<ApprovalSubmission>({ kind: "idle" });

  const actions = record.actions ?? [];
  const usesTextFallback = actions.length === 0;
  const denyAction =
    actions.find((action) => DENY_ACTION_IDS.has(action.id.toLowerCase())) ??
    (actions.length > 1 ? actions.at(-1) : undefined);
  const title =
    record.title?.trim() ||
    (record.kind === "auth"
      ? "Authentication required"
      : record.kind === "permission"
        ? "Permission required"
        : "Action needed");
  const detail = record.msg?.trim() ?? "";
  const blocked = disabled || submission.kind === "pending" || submission.kind === "settled";

  const triggerAction = async (actionId: string): Promise<void> => {
    setSubmission({ kind: "pending", actionId });
    try {
      await onAct({ id: record.id, action: actionId });
      setSubmission({ kind: "settled" });
    } catch (cause: unknown) {
      setSubmission({
        kind: "failed",
        message: cause instanceof Error ? cause.message : "Action failed",
      });
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setSubmission({ kind: "pending" });
    try {
      await onAct({ id: record.id, text: value });
      setValue("");
      setSubmission({ kind: "settled" });
    } catch (cause: unknown) {
      setSubmission({
        kind: "failed",
        message: cause instanceof Error ? cause.message : "Action failed",
      });
    }
  };

  return (
    <TraySurface label={record.kind === "auth" ? "Authentication" : "Approval"}>
      <TrayCard
        role="group"
        tabIndex={-1}
        ref={takeFocus}
        aria-labelledby={`${id}-title`}
        aria-describedby={detail === "" ? undefined : `${id}-detail`}
        data-part={record.kind === "auth" ? "ask/auth" : "ask/approval"}
        data-testid="activity-card"
        data-record-id={record.id}
        xstyle={focus.ringInset}
        onKeyDown={(event) => {
          if (event.key !== "Escape") {
            moveFocus(event);

            return;
          }

          if (event.defaultPrevented || blocked) return;
          if (denyAction === undefined) return;
          event.preventDefault();
          event.stopPropagation();
          void triggerAction(denyAction.id);
        }}
      >
        <h2 id={`${id}-title`} {...props(text.base, approvalCardStyles.title)}>
          {title}
        </h2>
        {origin !== undefined && (
          <TrayStatus>
            <AskedBy origin={origin} />
          </TrayStatus>
        )}
        {detail !== "" && (
          <pre id={`${id}-detail`} {...props(text.code, approvalCardStyles.detail)}>
            {detail}
          </pre>
        )}
        {usesTextFallback ? (
          <form onSubmit={(event) => void handleSubmit(event)} {...props(approvalCardStyles.form)}>
            <Input
              type="text"
              size="sm"
              value={value}
              disabled={blocked}
              aria-label={title}
              placeholder="Enter response…"
              xstyle={approvalCardStyles.input}
              data-testid="activity-text-input"
              onValueChange={setValue}
            />
            <Button
              type="submit"
              size="sm"
              variant="solid"
              disabled={blocked || value.trim() === ""}
              loading={submission.kind === "pending"}
              data-testid="activity-submit"
            >
              Send
            </Button>
          </form>
        ) : (
          <TrayActions>
            {actions.map((action, index) => (
              <Button
                key={action.id}
                size="sm"
                type="button"
                variant={index === 0 ? "solid" : "outline"}
                aria-keyshortcuts={action.id === denyAction?.id ? "Escape" : undefined}
                disabled={blocked}
                loading={submission.kind === "pending" && submission.actionId === action.id}
                data-testid="activity-action"
                data-action-id={action.id}
                onClick={() => void triggerAction(action.id)}
              >
                {action.label}
              </Button>
            ))}
          </TrayActions>
        )}
        {submission.kind === "pending" && (
          <TrayStatus role="status">Sending your answer…</TrayStatus>
        )}
        {submission.kind === "failed" && (
          <TrayStatus role="alert" data-testid="activity-error">
            {submission.message}
          </TrayStatus>
        )}
      </TrayCard>
    </TraySurface>
  );
}
