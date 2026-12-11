import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { MorphText } from "../components/morph-text.tsx";
import { Prose } from "../markdown/prose.tsx";
import { activityStyles } from "./activity.stylex.ts";
import { reasoningHeading } from "./reasoning-heading.ts";
import { useShownLive } from "./step-group-open.ts";
import { stepGroupStyles } from "./step-group.stylex.ts";

export type ThoughtView =
  | { readonly kind: "label"; readonly streaming: boolean; readonly label: string }
  | {
      readonly kind: "folded" | "unfolded";
      readonly streaming: boolean;
      readonly label: string;
      readonly body: string;
    };

export function thoughtView(
  markdown: string,
  streaming: boolean,
  unfolded: boolean,
): ThoughtView | null {
  if (markdown.trim() === "" && !streaming) return null;
  const split = streaming || unfolded ? undefined : reasoningHeading(markdown);
  const label = streaming ? "Thinking" : (split?.title ?? "Thought");
  const body = split === undefined ? markdown : split.body;

  if (body.trim() === "") return { kind: "label", streaming, label };

  return { kind: unfolded ? "unfolded" : "folded", streaming, label, body };
}

export function thoughtProse(
  markdown: string,
  streaming: boolean,
  titled: boolean,
): { readonly markdown: string; readonly streaming: boolean } {
  return { markdown: titled && !streaming ? reasoningHeading(markdown).body : markdown, streaming };
}

export function ThinkingLine({
  text: reasoning,
  streaming = false,
  live = false,
  thoughtKey,
}: {
  readonly text: string;
  readonly streaming?: boolean;
  readonly live?: boolean;
  readonly thoughtKey?: string;
}): ReactElement | null {
  const [open, setOpen] = useState<boolean | undefined>();
  const unfolded = useShownLive(thoughtKey, live);
  const thought = thoughtView(reasoning, streaming, unfolded);

  if (thought === null) return null;

  const label = (
    <span {...props(stepGroupStyles.verb, thought.streaming && activityStyles.shimmer)}>
      <MorphText text={thought.label} />
    </span>
  );

  if (thought.kind === "label") return <div {...props(stepGroupStyles.status)}>{label}</div>;

  const prose = (
    <div {...props(stepGroupStyles.calls, stepGroupStyles.thinking)}>
      <Prose markdown={thought.body} streaming={thought.streaming} />
    </div>
  );

  if (thought.kind === "unfolded") {
    return (
      <div aria-busy={thought.streaming || undefined} {...props(stepGroupStyles.root)}>
        <div {...props(stepGroupStyles.status)}>{label}</div>
        {prose}
      </div>
    );
  }

  return (
    <Collapsible.Root
      open={open ?? thought.streaming}
      onOpenChange={setOpen}
      aria-busy={thought.streaming || undefined}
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
