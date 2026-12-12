import { controlRoot } from "@nyte-ai/ui/styles/control.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props, when } from "@stylexjs/stylex";
import type { ReactElement } from "react";

const styles = create({
  stats: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s2,
    flexShrink: 0,
    fontFamily: type.fontMono,
    letterSpacing: "0.03em",
  },
  count: {
    color: {
      default: role.contentAccent,
      [when.ancestor(
        ":is([data-change-stats-control]):is(:active, [aria-expanded=true], [data-pressed], [data-highlighted]):not(:disabled, [data-disabled])",
        controlRoot,
      )]: "inherit",
    },
  },
});

export interface ChangeStatsProps {
  readonly added: number;
  readonly removed: number;
}

export function ChangeStats({ added, removed }: ChangeStatsProps): ReactElement | null {
  if (added === 0 && removed === 0) return null;

  return (
    <span
      aria-label={`${String(added)} added, ${String(removed)} removed`}
      {...props(styles.stats)}
    >
      {added > 0 && <span {...props(styles.count)}>+{String(added)}</span>}
      {removed > 0 && <span {...props(intent.danger, styles.count)}>-{String(removed)}</span>}
    </span>
  );
}
