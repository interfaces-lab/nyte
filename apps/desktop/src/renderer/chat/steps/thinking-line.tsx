import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { activityStyles } from "../shimmer.stylex.ts";
import { stepGroupStyles } from "./group.stylex.ts";
import { Prose } from "../../shared/prose.tsx";
import type { ThinkingPart } from "@nyte-ai/sdk/view";
import { thoughtView } from "@nyte-ai/sdk/view";
import { useShownLive } from "./use-group-open.ts";
import { MorphText } from "../../shared/morph-text.tsx";

/**
 * One thinking part in a step group: a label that shimmers while it streams and opens to the reasoning.
 * `text` is the reasoning's markdown. A part streamed live stays unfolded when the chat is opened again,
 * remembered under `thoughtKey`. Renders nothing when the part has nothing to show.
 */
export function ThinkingLine({
  thought: part,
  text: reasoning,
  live = false,
  thoughtKey,
}: {
  thought: ThinkingPart;
  text: string;
  live?: boolean;
  thoughtKey?: string;
}): ReactElement | null {
  const [open, setOpen] = useState<boolean | undefined>();
  const unfolded = useShownLive(thoughtKey, live);
  const thought = thoughtView(part, reasoning, unfolded);

  if (thought === null) return null;
  const streaming = thought.streaming;

  const label = (
    <span {...props(stepGroupStyles.verb, streaming && activityStyles.shimmer)}>
      <MorphText text={thought.label} />
    </span>
  );

  if (thought.kind === "label") return <div {...props(stepGroupStyles.status)}>{label}</div>;

  const prose = (
    <div {...props(stepGroupStyles.calls, stepGroupStyles.thinking)}>
      <Prose markdown={thought.body} streaming={streaming} />
    </div>
  );

  if (thought.kind === "unfolded") {
    return (
      <div aria-busy={streaming || undefined} {...props(stepGroupStyles.root)}>
        <div {...props(stepGroupStyles.status)}>{label}</div>
        {prose}
      </div>
    );
  }

  return (
    <Collapsible.Root
      open={open ?? streaming}
      onOpenChange={setOpen}
      aria-busy={streaming || undefined}
      xstyle={stepGroupStyles.root}
    >
      <Collapsible.Trigger variant="plain" xstyle={[stepGroupStyles.toggle, focus.ring]}>
        {label}
        <Collapsible.Chevron xstyle={stepGroupStyles.chevron} />
      </Collapsible.Trigger>
      <Collapsible.Panel>{prose}</Collapsible.Panel>
    </Collapsible.Root>
  );
}
