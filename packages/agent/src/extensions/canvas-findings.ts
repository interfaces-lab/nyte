import type { CanvasLayoutFinding } from "@nyte-ai/sdk/server";

export const CANVAS_WIDTHS = { chat: 688, phone: 358 } as const;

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
