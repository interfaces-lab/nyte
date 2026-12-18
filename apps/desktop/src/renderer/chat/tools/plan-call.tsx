import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { planSteps, toolFacts, toolVerbs } from "@nyte-ai/sdk/view";
import type { PlanStatus, PlanStep, ToolClass, ToolPart } from "@nyte-ai/sdk/view";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Icon } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { glyph, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { MorphText } from "../../shared/morph-text.tsx";
import { activityStyles } from "../shimmer.stylex.ts";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolLineView, ToolOutcome, toolLineStyles } from "./tool-line.tsx";
import { useFullInput } from "./use-full-input.ts";

const styles = create({
  list: {
    display: "flex",
    flexDirection: "column",
    gap: space.s0_5,
    margin: 0,
    paddingBlock: space.s1,
    paddingInline: 0,
    listStyleType: "none",
  },
  step: {
    display: "flex",
    alignItems: "flex-start",
    gap: space.s1_5,
    minWidth: 0,
    color: role.contentSecondary,
    lineHeight: type.leadingBase,
    overflowWrap: "anywhere",
    userSelect: "text",
  },
  done: { color: role.contentTertiary },
  active: { color: role.contentPrimary, fontWeight: type.weightMedium },
  mark: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: glyph.sm,
    height: type.leadingBase,
  },
  pending: {
    display: "block",
    boxSizing: "border-box",
    width: glyph.xs,
    height: glyph.xs,
    borderRadius: radius.pill,
  },
});

const STATUS_LABELS = {
  pending: "Pending",
  active: "In progress",
  done: "Done",
} as const satisfies Readonly<Record<PlanStatus, string>>;

function StepMark({ status }: { readonly status: PlanStatus }): ReactElement {
  switch (status) {
    case "done":
      return <Icon name="circle-check" size="sm" label={STATUS_LABELS.done} />;
    case "active":
      return <Icon name="arrow-right" size="sm" label={STATUS_LABELS.active} />;
    case "pending":
      return (
        <span
          role="img"
          aria-label={STATUS_LABELS.pending}
          {...props(styles.pending, hairline.ring)}
        />
      );
    default: {
      const _exhaustive: never = status;

      return _exhaustive;
    }
  }
}

function PlanList({ steps }: { readonly steps: readonly PlanStep[] }): ReactElement {
  return (
    <ol {...props(styles.list)}>
      {steps.map((step, index) => (
        <li
          // oxlint-disable-next-line react/no-array-index-key -- a step has no ID and keeps no state; a plan that changes redraws it in place
          key={index}
          {...props(
            styles.step,
            step.status === "done" && styles.done,
            step.status === "active" && styles.active,
          )}
        >
          <span {...props(styles.mark)}>
            <StepMark status={step.status} />
          </span>
          <span>{step.text}</span>
        </li>
      ))}
    </ol>
  );
}

/**
 * The plan the agent set with `update_plan`: one line that says how far it is, which opens to its
 * steps, the done ones checked and the one in progress leading.
 */
export function PlanCallView({
  call,
  toolClass,
  cwd,
}: {
  readonly call: ToolPart;
  readonly toolClass: Extract<ToolClass, { readonly kind: "custom" }>;
  readonly cwd: string | undefined;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const steps = planSteps(useFullInput(call, true));
  const { status, running, verb } = toolFacts(call, { verbs: toolVerbs(toolClass) });

  if (steps.length === 0) {
    return <ToolLineView call={call} toolClass={toolClass} cwd={cwd} />;
  }

  const dimmed = status.tone === "stopped" && toolLineStyles.dimmed;
  const done = steps.filter((step) => step.status === "done").length;

  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} xstyle={toolCardStyles.stack}>
      <Collapsible.Trigger
        variant="plain"
        xstyle={[toolLineStyles.line, toolLineStyles.clickable, dimmed, focus.ringInset]}
      >
        <span {...props(toolLineStyles.action, running && activityStyles.shimmer)}>
          {verb === undefined ? "Plan" : <MorphText text={verb} />}
        </span>
        <span
          {...props(toolLineStyles.details)}
        >{`${String(done)} of ${String(steps.length)} done`}</span>
        <ToolOutcome status={status} />
        <Collapsible.Chevron size="xs" xstyle={toolLineStyles.chevron} />
      </Collapsible.Trigger>
      <Collapsible.Panel data-tool-body role="region" aria-label="Plan">
        <PlanList steps={steps} />
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
