import { create, props } from "@stylexjs/stylex";
import { useId } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { APPROVAL_ACTIONS, approvalPrompt, openApprovals } from "@nyte-ai/plugin/approvals/schema";
import type { ApprovalDecision, OpenApproval } from "@nyte-ai/plugin/approvals/schema";
import type { SessionId } from "@nyte-ai/sdk";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@nyte-ai/ui/button";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { connection } from "../../data/connection.ts";
import { requireAnswered, useOpenAsks } from "./asks.ts";
import type { Ask } from "./asks.ts";
import { Tray } from "./tray.tsx";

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

function ApprovalCard({
  ask,
  disabled,
}: {
  readonly ask: Ask<OpenApproval>;
  readonly disabled: boolean;
}): ReactElement {
  const id = useId();

  const answer = useMutation({
    mutationKey: ["approval", "answer"],
    retry: false,
    mutationFn: async (decision: ApprovalDecision) =>
      requireAnswered(
        await connection().session(ask.sessionId).part(ask.request.part).act(decision, {}),
        "approval",
      ),
  });

  const prompt = approvalPrompt(ask.request);
  const blocked = disabled || answer.isPending || answer.isSuccess;

  return (
    <Tray.Card
      onKeyDown={(event) => {
        if (event.key !== "Escape") {
          moveFocus(event);

          return;
        }

        if (event.defaultPrevented || blocked) return;
        event.preventDefault();
        event.stopPropagation();
        answer.mutate("deny");
      }}
      role="group"
      tabIndex={-1}
      ref={takeFocus}
      aria-labelledby={`${id}-title`}
      aria-describedby={prompt.detail === "" ? undefined : `${id}-detail`}
      data-part="ask/approval"
      xstyle={focus.ringInset}
    >
      <h2 id={`${id}-title`} {...props(text.base, styles.title)}>
        {prompt.title}
      </h2>
      {ask.origin !== undefined && <Tray.Status>Asked by {ask.origin.title}</Tray.Status>}
      {prompt.detail !== "" && (
        <pre id={`${id}-detail`} {...props(text.code, styles.detail)}>
          {prompt.detail}
        </pre>
      )}
      <Tray.Actions>
        {APPROVAL_ACTIONS.map(({ action, label }, index) => (
          <Button
            key={action}
            size="sm"
            variant={index === 0 ? "solid" : "outline"}
            aria-keyshortcuts={action === "deny" ? "Escape" : undefined}
            disabled={blocked}
            onClick={() => answer.mutate(action)}
          >
            {label}
          </Button>
        ))}
      </Tray.Actions>
      {answer.isPending && <Tray.Status role="status">Sending your answer…</Tray.Status>}
      {answer.isError && <Tray.Status role="alert">{answer.error.message}</Tray.Status>}
    </Tray.Card>
  );
}

export function ApprovalTray({
  sessionId,
  disabled,
}: {
  readonly sessionId: SessionId;
  readonly disabled: boolean;
}): ReactElement {
  const [ask] = useOpenAsks(openApprovals, sessionId);

  return (
    <Tray open={ask !== undefined} label="Approval">
      {ask !== undefined && (
        <ApprovalCard key={`${ask.sessionId}:${ask.request.part}`} ask={ask} disabled={disabled} />
      )}
    </Tray>
  );
}
