import { MERMAID_COLORS, cleanMermaidSvg } from "@nyte-ai/ui/mermaid-theme";
import type { renderMermaidSVG as renderMermaidSvgFn } from "beautiful-mermaid";
import { Suspense, use } from "react";

type RenderMermaidSVG = typeof renderMermaidSvgFn;

const ESCAPED_NEWLINE = String.raw`\n`;

let renderer: RenderMermaidSVG | undefined;
let loading: Promise<RenderMermaidSVG> | undefined;

function loadRenderer(): Promise<RenderMermaidSVG> {
  if (renderer) return Promise.resolve(renderer);

  loading ??= import("beautiful-mermaid").then((mod) => {
    renderer = mod.renderMermaidSVG;
    return mod.renderMermaidSVG;
  });

  return loading;
}

function MermaidDiagram({ chart }: { chart: string }) {
  const renderMermaidSVG = renderer ?? use(loadRenderer());
  const svg = cleanMermaidSvg(
    renderMermaidSVG(chart.replaceAll(ESCAPED_NEWLINE, "\n"), {
      ...MERMAID_COLORS,
      transparent: true,
    }),
  );

  return <div className="docs-mermaid" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function Mermaid({ chart }: { chart: string }) {
  return (
    <Suspense fallback={null}>
      <MermaidDiagram chart={chart} />
    </Suspense>
  );
}
