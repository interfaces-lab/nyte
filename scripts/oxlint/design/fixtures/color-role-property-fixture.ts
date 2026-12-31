import { create } from "@stylexjs/stylex";

declare const role: Record<
  | "contentPrimary"
  | "contentAccent"
  | "strokeTertiary"
  | "strokeQuaternary"
  | "fillTertiary"
  | "bgElevated"
  | "bgInteractiveStrong"
  | "popupMaterial",
  string
>;

declare const radius: { pill: string; card: string };

declare const space: { px: string; s2: string };

declare const strokeWidth: { hairline: string };

declare const appearance: { focusRing: string };

/**
 * Every value here is deliberate. `color-role-property.test.mjs` asserts the
 * exact set of lines the rule reports.
 */
export const styles = create({
  ink: { color: role.contentPrimary, caretColor: role.contentAccent },
  border: { borderColor: role.strokeTertiary, outlineColor: role.strokeQuaternary },
  shorthand: { borderBlockEnd: `1px solid ${role.strokeTertiary}` },
  fills: { backgroundColor: role.fillTertiary },
  materials: { backgroundColor: { default: role.popupMaterial, ":hover": role.bgElevated } },
  keywords: { color: "currentColor", borderColor: "transparent", backgroundColor: "inherit" },
  mixed: { backgroundColor: `color-mix(in srgb, ${role.bgElevated} 50%, transparent)` },
  focus: { outlineColor: appearance.focusRing },
  divider: { height: strokeWidth.hairline, backgroundColor: role.strokeTertiary },
  rule: { "::before": { content: '""', width: 1, backgroundColor: role.strokeQuaternary } },
  tick: { width: space.px, backgroundColor: role.contentPrimary },
  dot: { width: space.s2, borderRadius: radius.pill, backgroundColor: role.contentAccent },
  dotLit: { backgroundColor: role.contentPrimary },
  inkOnFill: { color: role.fillTertiary },
  inkOnStroke: { color: { default: role.contentPrimary, ":hover": role.strokeTertiary } },
  strokeOnContent: { borderColor: role.contentPrimary },
  strokeOnFill: { outlineColor: role.bgInteractiveStrong },
  shorthandOnContent: { borderInlineStart: `2px solid ${role.contentAccent}` },
  roundCard: { borderRadius: radius.card, backgroundColor: role.contentPrimary },
  strokeDot: { borderRadius: radius.pill, backgroundColor: role.strokeTertiary },
  chosen: (on: boolean) => ({ color: on ? role.contentPrimary : role.bgElevated }),
});

export const unmarked = create({
  modifier: { backgroundColor: role.contentPrimary },
  fillOnContent: { backgroundColor: role.contentAccent },
  fillOnStroke: { backgroundColor: role.strokeTertiary },
  rawVariable: { backgroundColor: "var(--nyte-content-primary)" },
  mixedOnContent: { backgroundColor: `color-mix(in srgb, ${role.contentAccent} 12%, transparent)` },
});

export const strokeLines = create({
  line: { height: 1, backgroundColor: role.strokeTertiary },
  inkVariant: { backgroundColor: role.contentPrimary },
});
