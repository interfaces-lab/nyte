// The closed workbench's rail. The app's WorkbenchRail reads git and usage from a live server, so its
// rows are set here with the same Row, styles and icons.
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import { ChangeStats } from "../../../apps/desktop/src/renderer/shared/change-stats.tsx";
import { describeKind } from "../../../apps/desktop/src/renderer/workbench/kinds.ts";
import { launchKinds } from "../../../apps/desktop/src/renderer/workbench/tab-views.ts";
import { workbenchStyles as styles } from "../../../apps/desktop/src/renderer/workbench/workbench.stylex.ts";
import { BRANCH } from "./fixtures.ts";

function Line({
  icon,
  label,
  detail,
  value = false,
  children,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly detail?: string;
  readonly value?: boolean;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <Row xstyle={[text.base, styles.railRow, value && styles.railValue]}>
      <Row.Leading>
        <Icon name={icon} size="sm" />
      </Row.Leading>
      <Row.Label xstyle={styles.railLabel}>{label}</Row.Label>
      {detail !== undefined && <span {...props(styles.railDetail)}>{detail}</span>}
      {children}
    </Row>
  );
}

function Chevrons({
  side,
  expand,
}: {
  readonly side: "left" | "right";
  readonly expand: boolean;
}): ReactElement {
  return (
    <Button
      size="sm"
      iconOnly
      aria-label={expand ? "Expand workbench" : "Collapse workbench"}
      style={expand ? undefined : { marginInlineStart: "auto" }}
    >
      <span
        {...props(styles.doubleChevron, (side === "right") === expand && styles.doubleChevronBack)}
      >
        <Icon name="chevron-right" size="2xs" />
        <span {...props(styles.doubleChevronTrail)}>
          <Icon name="chevron-right" size="2xs" />
        </span>
      </span>
    </Button>
  );
}

export function Rail({
  side,
  icons,
}: {
  readonly folder: string;
  readonly side: "left" | "right";
  readonly icons: boolean;
}): ReactElement {
  if (icons) {
    return (
      <section aria-label="Workbench" {...props(styles.panel, styles.railHostCompact)}>
        <nav {...props(styles.iconRail)}>
          <Chevrons side={side} expand />
          <span aria-hidden {...props(styles.iconRailDivider)} />
          {launchKinds().map((kind) => (
            <Button
              key={kind}
              size="sm"
              iconOnly
              icon={describeKind(kind).icon}
              aria-label={describeKind(kind).label}
            />
          ))}
        </nav>
      </section>
    );
  }

  return (
    <section aria-label="Workbench" {...props(styles.panel, styles.railHost)}>
      <nav {...props(styles.rail)}>
        <section {...props(styles.railSection)}>
          <Line icon="speed-low" label="$1.84" value>
            <Chevrons side={side} expand={false} />
          </Line>
          <Line icon="ruler" label="31% used" detail="62K / 200K" value />
          <Line icon="git-branch" label={BRANCH} value />
          <Line icon="diff" label="Changes" value>
            <ChangeStats added={119} removed={37} />
          </Line>
        </section>
        <section {...props(styles.railSection)}>
          <div {...props(styles.railHeading)}>
            <span {...props(styles.railHeadingText)}>On nyte</span>
          </div>
          {launchKinds()
            .filter((kind) => kind !== "changes")
            .map((kind) => (
              <Line key={kind} icon={describeKind(kind).icon} label={describeKind(kind).label} />
            ))}
        </section>
      </nav>
    </section>
  );
}
