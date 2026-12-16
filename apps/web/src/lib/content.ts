import { defineDocs } from "fumadocs-mdx/macro";

export type Site = "docs" | "design";

/**
 * The docs and design collections. The server reads their pages through
 * `docs.ts`. The browser gets only the compiled content of each page, which
 * `pageContent` loads when a page renders.
 */
export const docsContent = defineDocs({
  dir: "content/docs",
  docs: { postprocess: { includeProcessedMarkdown: true } },
});

export const designContent = defineDocs({
  dir: "content/design",
  docs: { postprocess: { includeProcessedMarkdown: true } },
});

const clients = { docs: docsContent.client(), design: designContent.client() };

/** The compiled content of the page at `path` in `site`, which loads on demand. */
export function pageContent({ site, path }: { site: Site; path: string }) {
  const content = clients[site].getPage(path);

  if (!content) throw new Error(`No ${site} page at ${path}`);

  return content;
}
