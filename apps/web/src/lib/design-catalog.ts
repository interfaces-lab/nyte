import { allDesignPages } from "./docs";
import type { DocPage } from "./docs";

/** A design page's place in its section, as the page's card shows it. */
export interface CatalogEntry {
  readonly page: DocPage;
  readonly number: string;
  readonly total: number;
}

const sections = new Set(allDesignPages().flatMap((page) => (page.section ? [page.section] : [])));

const entries = new Map(
  [...sections].flatMap((label) => {
    const pages = allDesignPages().filter((page) => page.section === label && !page.overview);

    return pages.map((page, index) => [
      page.url,
      { page, number: String(index + 1).padStart(2, "0"), total: pages.length },
    ]);
  }),
);

export function findEntry(url: string): CatalogEntry | undefined {
  return entries.get(url);
}
