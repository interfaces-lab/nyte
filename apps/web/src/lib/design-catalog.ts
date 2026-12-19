import { allDesignPages } from "./docs";
import type { DocPage } from "./docs";

/** A design page's place in its section, as the page's card shows it. */
export interface CatalogEntry {
  readonly page: DocPage;
  /** The page's position in its section, from 1, padded to two digits, such as `"03"`. */
  readonly number: string;
  /** How many pages the section holds, not counting its overview. */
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

/** The catalog entry of the design page at `url`. Overview pages and unknown URLs have none. */
export function findEntry(url: string): CatalogEntry | undefined {
  return entries.get(url);
}
