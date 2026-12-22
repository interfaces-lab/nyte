import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

import { Icon } from "../icon.tsx";
import type { IconProps } from "../icon.tsx";
import { intent, surfaceTheme } from "../surface-theme.ts";
import { role } from "../styles/vars.stylex.ts";

export type DiagnosticSeverity = "error" | "warning" | "information" | "hint";

const ICONS = {
  error: { name: "circle-x", variant: "filled" },
  warning: { name: "triangle-alert", variant: "filled" },
  information: { name: "circle-info", variant: "filled" },
  hint: { name: "circle-info" },
} as const satisfies Record<DiagnosticSeverity, IconProps>;

const SCOPES = {
  error: intent.danger,
  warning: surfaceTheme.yellow,
  information: surfaceTheme.blue,
  hint: undefined,
} as const satisfies Record<DiagnosticSeverity, unknown>;

const styles = create({
  mark: { display: "inline-flex", flexShrink: 0, color: role.strokeAccent },
  hint: { color: role.contentTertiary },
});

export function DiagnosticIcon({
  severity,
  size = "sm",
}: {
  readonly severity: DiagnosticSeverity;
  readonly size?: "sm" | "md";
}): ReactElement {
  const scope = SCOPES[severity];

  return (
    <span aria-hidden="true" {...props(scope, styles.mark, scope === undefined && styles.hint)}>
      <Icon {...ICONS[severity]} size={size} />
    </span>
  );
}
