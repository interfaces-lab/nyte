import { defineDocs } from "fumadocs-mdx/macro";

/** The three sites the app serves pages for, one content collection each. */
export type Site = "docs" | "design" | "legal";

/**
 * The docs collection, from `content/docs`. The server reads its pages
 * through `docs.ts`. The browser gets only the compiled content of each
 * page, which `pageContent` loads when a page renders.
 */
export const docsContent = defineDocs({
  dir: "content/docs",
  docs: { postprocess: { includeProcessedMarkdown: true } },
});

/** The design collection, from `content/design`, served under `/design` and at the root of design.nyte.sh. */
export const designContent = defineDocs({
  dir: "content/design",
  docs: { postprocess: { includeProcessedMarkdown: true } },
});

/** The legal collection, from `content/legal`, served at the site root. */
export const legalContent = defineDocs({ dir: "content/legal" });

const clients = {
  docs: docsContent.client(),
  design: designContent.client(),
  legal: legalContent.client(),
};

/**
 * The compiled content of the page at `path` in `site`, which loads on demand.
 * `path` is the page's file in its collection, as `DocPage.path` gives it.
 * It throws when the collection has no such file.
 */
export function pageContent({ site, path }: { site: Site; path: string }) {
  const content = clients[site].getPage(path);

  if (!content) throw new Error(`No ${site} page at ${path}`);

  return content;
}
