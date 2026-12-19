import { MERMAID_COLORS, cleanMermaidSvg } from "../mermaid-theme.ts";
import { renderMermaidSVG } from "beautiful-mermaid";

/** A drawn diagram as SVG, or `source` when the diagram should show as its code instead. */
export type DiagramResult =
  | { readonly kind: "diagram"; readonly svg: string }
  | { readonly kind: "source" };

/**
 * Draws Mermaid source as SVG in Nyte's diagram colours. Source that fails to parse, is too long,
 * or draws too large an SVG comes back as `source`.
 */
export function renderDiagram(source: string): DiagramResult {
  if (source.length > 8000 || source.split("\n").length > 120) {
    return { kind: "source" };
  }

  try {
    const svg = cleanMermaidSvg(
      renderMermaidSVG(source, { ...MERMAID_COLORS, padding: 24, transparent: true }),
    ).replace(/<svg\b[^>]*>/, wholePixelSize);

    return svg.length > 500_000 ? { kind: "source" } : { kind: "diagram", svg };
  } catch {
    return { kind: "source" };
  }
}

function wholePixelSize(tag: string): string {
  return tag.replaceAll(
    /\b(width|height)="(\d+(?:\.\d+)?)"/g,
    (_match, name: string, value: string) =>
      `${name}="${String(2 * Math.ceil(Number(value) / 2))}"`,
  );
}
