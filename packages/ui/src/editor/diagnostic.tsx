import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { FILLED_GLYPHS, GLYPHS } from "../glyphs/selected.generated.ts";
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

/** A problem's severity as a filled shape on its hue, so it never rests on colour alone. */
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

const templates = new Map<DiagnosticSeverity, SVGElement>();

/**
 * The severity glyph as a detached SVG element coloured by `currentColor`, for surfaces that
 * build their DOM outside React, such as the editor's marker popover in its shadow root.
 */
export function diagnosticGlyph(severity: DiagnosticSeverity): SVGElement {
  const template = templates.get(severity) ?? renderTemplate(severity);

  templates.set(severity, template);
  const clone = template.cloneNode(true);

  if (!(clone instanceof SVGElement)) throw new Error("A severity glyph rendered no SVG.");

  return clone;
}

function renderTemplate(severity: DiagnosticSeverity): SVGElement {
  const icon = ICONS[severity];
  const Glyph = "variant" in icon ? FILLED_GLYPHS[icon.name] : GLYPHS[icon.name];
  const host = document.createElement("div");
  const root = createRoot(host);

  flushSync(() => root.render(<Glyph size="100%" />));
  const rendered = host.firstElementChild;
  root.unmount();

  if (!(rendered instanceof SVGElement)) throw new Error("A severity glyph rendered no SVG.");

  return rendered;
}
