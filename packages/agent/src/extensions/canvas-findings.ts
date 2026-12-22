import type { CanvasLayoutFinding } from "@nyte-ai/sdk/server";

/** The widths a canvas is drawn and checked at, in pixels. */
export const CANVAS_WIDTHS = { chat: 808, phone: 358 } as const;

/** Lists layout findings for the model, each rule once with its fix. */
export function describeCanvasFindings(findings: readonly CanvasLayoutFinding[]): string {
  const everywhere = Object.values(CANVAS_WIDTHS).length;

  return [
    `Layout findings (${String(findings.length)}):`,
    ...[...new Set(findings.map((finding) => finding.rule))].flatMap((rule) => {
      const broken = findings.filter((finding) => finding.rule === rule);

      return [
        `${rule}: ${broken[0]?.fix ?? ""}.`,
        ...broken.map((finding) =>
          finding.widths.length === everywhere
            ? `- ${finding.message}.`
            : `- ${finding.message} (at ${finding.widths.join(", ")} px wide).`,
        ),
      ];
    }),
  ].join("\n");
}
