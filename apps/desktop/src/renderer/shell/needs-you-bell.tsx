import { Button } from "@nyte-ai/ui/button";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

const BADGE_CAP = 9;

const styles = create({
  anchor: { position: "relative", display: "inline-flex" },
  badge: {
    position: "absolute",
    insetBlockStart: `calc(-1 * ${space.s0_5})`,
    insetInlineEnd: `calc(-1 * ${space.s0_5})`,
    minWidth: type.leadingXs,
    height: type.leadingXs,
    paddingInline: space.s1,
    boxSizing: "border-box",
    borderRadius: radius.pill,
    backgroundColor: role.bgInteractiveStrong,
    boxShadow: `0 0 0 ${space.s0_5} ${role.bgChrome}`,
    color: role.contentOnInteractiveStrong,
    fontWeight: type.weightSemibold,
    textAlign: "center",
    pointerEvents: "none",
  },
  urgent: { backgroundColor: role.buttonFill },
});

export interface NeedsYouBellProps {
  readonly count?: number;
  readonly urgent?: boolean;
  readonly onClick?: () => void;
}

export function NeedsYouBell({
  count = 0,
  urgent = false,
  onClick,
}: NeedsYouBellProps): ReactElement {
  const ariaLabel =
    count === 0 ? "Needs You" : `Needs You, ${String(count)} ${count === 1 ? "item" : "items"}`;

  return (
    <span {...props(styles.anchor)}>
      <Button iconOnly icon="bell" aria-label={ariaLabel} onClick={onClick} />
      {count > 0 && (
        <span
          aria-hidden
          {...props(urgent && intent.danger, text.xs, styles.badge, urgent && styles.urgent)}
        >
          {count > BADGE_CAP ? `${String(BADGE_CAP)}+` : String(count)}
        </span>
      )}
    </span>
  );
}
