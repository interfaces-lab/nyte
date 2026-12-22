import { defineDocs } from "fumadocs-mdx/macro";

export type Site = "docs" | "design" | "legal";

export const docsContent = defineDocs({
  dir: "content/docs",
  docs: { postprocess: { includeProcessedMarkdown: true } },
});

export const designContent = defineDocs({
  dir: "content/design",
  docs: { postprocess: { includeProcessedMarkdown: true } },
});

export const legalContent = defineDocs({ dir: "content/legal" });

const clients = {
  docs: docsContent.client(),
  design: designContent.client(),
  legal: legalContent.client(),
};

export function pageContent({ site, path }: { site: Site; path: string }) {
  const content = clients[site].getPage(path);

  if (!content) throw new Error(`No ${site} page at ${path}`);

  return content;
}
