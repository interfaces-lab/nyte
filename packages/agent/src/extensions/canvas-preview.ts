import type { CanvasLayoutFinding, CanvasPreview } from "@nyte-ai/sdk/server";

export const CANVAS_PREVIEW_WIDTHS = { chat: 808, phone: 358 } as const;

const WIDTH_NAMES = { chat: "the chat column", phone: "a phone" } as const;

const CANVAS_MAX_HEIGHT = 2000;

export function describeCanvasPreview(report: CanvasPreview): string {
  const heights = (["chat", "phone"] as const).map((width) => {
    const height = report.heights[width];
    const scrolls =
      height > CANVAS_MAX_HEIGHT ? `, so it scrolls past ${CANVAS_MAX_HEIGHT} px` : "";

    return `At ${CANVAS_PREVIEW_WIDTHS[width]} px wide (${WIDTH_NAMES[width]}) it is ${height} px tall${scrolls}.`;
  });
  const errors = report.errors ?? [];
  const logs = report.console ?? [];
  const findings = report.findings ?? [];

  return [
    "Preview only; the user has not seen it. The screenshot is the chat-column render.",
    ...heights,
    ...(errors.length === 0
      ? ["No errors."]
      : [
          `Errors (${errors.length}):`,
          ...errors.map((error) => `- ${error.phase}: ${error.message}`),
        ]),
    ...(findings.length === 0 ? ["No layout findings."] : describeCanvasFindings(findings)),
    ...(logs.length === 0
      ? []
      : [`Console (${logs.length}):`, ...logs.map((entry) => `- [${entry.level}] ${entry.text}`)]),
  ].join("\n");
}

/**
 * The findings as an agent reads them: each rule's fix once, then one line per place it broke. A
 * width is named only when the finding shows at one of them, since most show at both.
 */
export function describeCanvasFindings(findings: readonly CanvasLayoutFinding[]): string[] {
  if (findings.length === 0) return [];
  const widths = Object.values(CANVAS_PREVIEW_WIDTHS).length;

  return [
    `Layout findings (${String(findings.length)}):`,
    ...[...new Set(findings.map((finding) => finding.rule))].flatMap((rule) => {
      const broken = findings.filter((finding) => finding.rule === rule);

      return [
        `${rule}: ${broken[0]?.fix ?? ""}.`,
        ...broken.map((finding) =>
          finding.widths.length === widths
            ? `- ${finding.message}.`
            : `- ${finding.message} (${finding.widths.join(", ")} px).`,
        ),
      ];
    }),
  ];
}
