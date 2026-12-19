import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { Card } from "@nyte-ai/ui/card";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Spinner } from "@nyte-ai/ui/spinner";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { activityStyles } from "../shimmer.stylex.ts";
import { MorphText } from "../../shared/morph-text.tsx";
import { toolCardStyles } from "./tool-card.stylex.ts";

export function ToolVerb({
  running,
  children,
}: {
  readonly running: boolean;
  readonly children: string;
}): ReactElement {
  return (
    <span {...props(toolCardStyles.verb, running && activityStyles.shimmer)}>
      <MorphText text={children} />
    </span>
  );
}

const BRANDS = new Map<string | undefined, { readonly icon: IconName; readonly label?: string }>([
  ["linear", { icon: "linear", label: "Linear" }],
  ["github", { icon: "github", label: "GitHub" }],
  ["github.com", { icon: "github" }],
  ["slack", { icon: "slack", label: "Slack" }],
  ["react.dev", { icon: "react" }],
  ["cloudflare", { icon: "cloudflare", label: "Cloudflare" }],
]);

export function brandName(name: string): string {
  return BRANDS.get(name)?.label ?? name;
}

export function ToolMark({
  icon,
  brand,
  running = false,
  small = false,
}: {
  readonly icon: IconName;
  readonly brand?: string;
  readonly running?: boolean;
  readonly small?: boolean;
}): ReactElement {
  return (
    <span aria-hidden="true" {...props(toolCardStyles.glyph, small && toolCardStyles.glyphXs)}>
      {running ? (
        <Spinner />
      ) : (
        <Icon name={BRANDS.get(brand)?.icon ?? icon} size={small ? "xs" : "sm"} />
      )}
    </span>
  );
}

/**
 * An outlined card for one tool call. Its header shows `mark` and `title` and opens the card to
 * `children`. `preview` shows under the header whether the card is open or not, and `label` names
 * the card for screen readers.
 */
export function ToolCard({
  label,
  mark,
  title,
  aside,
  preview,
  onOpenChange,
  children,
}: {
  readonly label: string;
  readonly mark: ReactNode;
  readonly title: ReactNode;
  readonly aside?: string;
  readonly preview?: ReactNode;
  readonly onOpenChange?: (open: boolean) => void;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Collapsible.Root onOpenChange={onOpenChange}>
      <Card
        variant="outline"
        padding={0}
        gap={0}
        role="group"
        aria-label={label}
        xstyle={toolCardStyles.card}
      >
        <Collapsible.Trigger variant="plain" xstyle={[toolCardStyles.header, focus.ringInset]}>
          {mark}
          <span {...props(toolCardStyles.title)}>{title}</span>
          {aside !== undefined && <span {...props(toolCardStyles.aside)}>{aside}</span>}
          <span aria-hidden="true" {...props(toolCardStyles.chevron)}>
            <Icon name="chevron-up-down" size="xs" />
          </span>
        </Collapsible.Trigger>
        {preview}
        <Collapsible.Panel data-tool-body>
          <div {...props(toolCardStyles.stack, hairline.blockStart)}>{children}</div>
        </Collapsible.Panel>
      </Card>
    </Collapsible.Root>
  );
}
