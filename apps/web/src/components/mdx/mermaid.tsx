import { MERMAID_COLORS, cleanMermaidSvg } from "@nyte-ai/ui/mermaid-theme";
import { renderMermaidSVG } from "beautiful-mermaid";

const ESCAPED_NEWLINE = String.raw`\n`;

export function Mermaid({ chart }: { chart: string }) {
  const svg = cleanMermaidSvg(
    renderMermaidSVG(chart.replaceAll(ESCAPED_NEWLINE, "\n"), {
      ...MERMAID_COLORS,
      transparent: true,
    }),
  );

  return <div className="docs-mermaid" dangerouslySetInnerHTML={{ __html: svg }} />;
}
