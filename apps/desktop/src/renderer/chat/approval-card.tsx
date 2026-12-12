import type { ActivityAction, ActivityRecord, Params } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { FormEvent, ReactElement } from "react";
import { TrayActions, TrayCard, TrayStatus, TraySurface } from "../shared/tray-surface.tsx";
import { approvalCardStyles } from "./approval-card.stylex.ts";

const DEFAULT_APPROVAL_ACTIONS: readonly ActivityAction[] = [
  { id: "allow", label: "Allow" },
  { id: "deny", label: "Deny" },
];

const DENY_ACTION_IDS = new Set(["deny", "decline", "reject", "cancel", "skip", "no"]);

type ApprovalSubmission =
  | { readonly kind: "idle" }
  | { readonly kind: "pending"; readonly actionId?: string }
  | { readonly kind: "settled" }
  | { readonly kind: "failed"; readonly message: string };

function fallbackTitle(record: ActivityRecord): string {
  if (record.title !== undefined && record.title.trim() !== "") return record.title;
  if (record.kind === "auth") return "Authentication required";
  if (record.kind === "permission") return "Permission required";
  return "Action needed";
}

function findDenyAction(actions: readonly ActivityAction[]): ActivityAction | undefined {
  const named = actions.find((action) => DENY_ACTION_IDS.has(action.id.toLowerCase()));
  if (named !== undefined) return named;
  return actions.length > 1 ? actions.at(-1) : undefined;
}

export interface ApprovalCardProps {
  readonly record: ActivityRecord;
  readonly disabled?: boolean;
  readonly onAct: (params: Params<"activity.act">) => Promise<void>;
}

export function ApprovalCard({ record, disabled = false, onAct }: ApprovalCardProps): ReactElement {
  const id = useId();
  const [value, setValue] = useState("");
  const [submission, setSubmission] = useState<ApprovalSubmission>({ kind: "idle" });

  const explicitActions = record.actions ?? [];
  const hasExplicitActions = explicitActions.length > 0;
  const usesTextFallback = !hasExplicitActions && record.kind !== "permission";
  const actions: readonly ActivityAction[] = hasExplicitActions
    ? explicitActions
    : usesTextFallback
      ? []
      : DEFAULT_APPROVAL_ACTIONS;
  const denyAction = findDenyAction(actions);
  const title = fallbackTitle(record);
  const detail = record.msg?.trim() ?? "";
  const blocked = disabled || submission.kind === "pending" || submission.kind === "settled";

  const triggerAction = async (actionId: string): Promise<void> => {
    if (blocked) return;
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
    if (blocked || value.trim() === "") return;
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
        aria-labelledby={`${id}-title`}
        aria-describedby={detail === "" ? undefined : `${id}-detail`}
        data-part={record.kind === "auth" ? "ask/auth" : "ask/approval"}
        data-testid="activity-card"
        data-record-id={record.id}
        xstyle={focus.ringInset}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || blocked) return;
          if (denyAction === undefined) return;
          event.preventDefault();
          event.stopPropagation();
          void triggerAction(denyAction.id);
        }}
      >
        <h2 id={`${id}-title`} {...props(text.base, approvalCardStyles.title)}>
          {title}
        </h2>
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
