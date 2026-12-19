// oxlint-disable-next-line import/no-namespace -- fumadocs names its page tree types for namespace use, as PageTree.Node.
import type * as PageTree from "fumadocs-core/page-tree";
import type { SearchAPI } from "fumadocs-core/search/server";
import { loader } from "fumadocs-core/source";
import { docMarkdown } from "@nyte-ai/ui/doc";
import type { ComponentDoc } from "@nyte-ai/ui/doc";
import { designContent, docsContent, legalContent } from "./content";
import type { Site } from "./content";
import { designRoute, docsRoute } from "./shared";

const sources = {
  docs: loader({ baseUrl: docsRoute, source: docsContent.toFumadocsSource() }),
  design: loader({
    baseUrl: designRoute,
    source: designContent.toFumadocsSource(),
    slugs: (file) => {
      const parts = file.path.replace(/\.mdx$/, "").split("/");

      if (parts.length === 1) return parts[0] === "index" ? [] : parts;

      return parts.at(-1) === "index" ? parts.slice(-2, -1) : parts.slice(-1);
    },
  }),
  legal: loader({ baseUrl: "/", source: legalContent.toFumadocsSource() }),
};

type Source = (typeof sources)[Site];

const componentDocs = Object.entries(
  import.meta.glob<ComponentDoc>("../../../../packages/ui/src/**/*.doc.ts", {
    eager: true,
    import: "doc",
  }),
).flatMap(([path, doc]) => {
  if (doc.status === "internal") return [];

  return [{ page: doc.page ?? path.slice(path.lastIndexOf("/") + 1, -".doc.ts".length), doc }];
});

export interface NavItem {
  title: string;
  href: string;
  overview?: boolean;
}

export interface NavSection {
  label?: string;
  items: [NavItem, ...NavItem[]];
}

/**
 * A page's place and metadata, everything about it but its content. It is
 * plain data, so server functions can send it to the browser.
 */
export interface DocPage {
  /** The site whose collection holds the page. */
  site: Site;
  /** The page's file in its collection, which `pageContent` loads. */
  path: string;
  /** The page's URL segments after its site's base path. */
  slugs: string[];
  url: string;
  title: string;
  description: string | undefined;
  /** The label of the sidebar section the page sits in, if the section has one. */
  section: string | undefined;
  /** Whether the page is a folder's `index.mdx`, the overview of its section. */
  overview: boolean;
  /** The page before this one in sidebar order. */
  previous: NavItem | undefined;
  /** The page after this one in sidebar order. */
  next: NavItem | undefined;
  /** The path of the page's Open Graph image. */
  imageUrl: string;
  /** The path of the page as Markdown, for agents. */
  markdownUrl: string;
  /** The docs of the `@nyte-ai/ui` entries a design page shows, from their doc files. */
  docs: readonly ComponentDoc[];
}

interface SiteData {
  pages: DocPage[];
  sections: NavSection[];
  byPath: Map<string, DocPage>;
}

function readSections(tree: PageTree.Root): { label?: string; urls: string[] }[] {
  const sections: { label?: string; urls: string[] }[] = [{ urls: [] }];

  const visit = (nodes: readonly PageTree.Node[]) => {
    for (const node of nodes) {
      if (node.type === "separator") {
        sections.push({
          label: typeof node.name === "string" ? node.name : undefined,
          urls: [],
        });
      } else if (node.type === "page") {
        sections.at(-1)?.urls.push(node.url);
      } else {
        if (node.index) sections.at(-1)?.urls.push(node.index.url);
        visit(node.children);
      }
    }
  };

  visit(tree.children);

  return sections.filter((section) => section.urls.length > 0);
}

function build(site: Site, source: Source): SiteData {
  const byUrl = new Map(source.getPages().map((page) => [page.url, page]));
  const sections = readSections(source.pageTree);

  const placed = sections.flatMap((section) =>
    section.urls.map((url) => {
      const page = byUrl.get(url);

      if (!page) throw new Error(`The page tree lists ${url}, which has no page`);
      byUrl.delete(url);

      return {
        page,
        section,
        item: {
          title: page.data.title,
          href: page.url,
          overview: /(?:^|\/)index\.mdx$/.test(page.path),
        },
      };
    }),
  );

  if (byUrl.size > 0) {
    throw new Error(
      `Add to a meta.json: ${[...byUrl.values()].map((page) => page.path).join(", ")}`,
    );
  }

  const pages = placed.map(({ page, section, item }, index): DocPage => ({
    site,
    path: page.path,
    slugs: page.slugs,
    url: page.url,
    title: page.data.title,
    description: page.data.description,
    section: section.label,
    overview: item.overview,
    previous: placed[index - 1]?.item,
    next: placed[index + 1]?.item,
    imageUrl: `/og${page.url}/image.png`,
    markdownUrl: `/llms.mdx${page.url}/content.md`,
    docs:
      site === "design"
        ? componentDocs.flatMap(({ page: name, doc }) =>
            name === page.slugs.join("/") ? [doc] : [],
          )
        : [],
  }));

  return {
    pages,
    sections: sections.flatMap((section): NavSection[] => {
      const [first, ...rest] = placed.flatMap(({ section: placedIn, item }) => {
        if (placedIn !== section) return [];

        return [item.title === section.label ? { ...item, title: "Overview" } : item];
      });

      return first ? [{ label: section.label, items: [first, ...rest] }] : [];
    }),
    byPath: new Map(pages.map((page) => [page.slugs.join("/"), page])),
  };
}

const sites = {
  docs: build("docs", sources.docs),
  design: build("design", sources.design),
  legal: build("legal", sources.legal),
};

/** The docs sidebar, in the order of the collection's `meta.json` files. */
export const docsNav: readonly NavSection[] = sites.docs.sections;

/** The design site sidebar, in the order of the collection's `meta.json` files. */
export const designNav: readonly NavSection[] = sites.design.sections;

/** The legal pages' sidebar. */
export const legalNav: readonly NavSection[] = sites.legal.sections;

/** Every docs page, in sidebar order. */
export function allDocs(): readonly DocPage[] {
  return sites.docs.pages;
}

/** Every design site page, in sidebar order. */
export function allDesignPages(): readonly DocPage[] {
  return sites.design.pages;
}

/** Every legal page, in sidebar order. */
export function allLegalPages(): readonly DocPage[] {
  return sites.legal.pages;
}

/** The docs and design pages, which search and the llms files cover. */
export function everyPage(): readonly DocPage[] {
  return [...sites.docs.pages, ...sites.design.pages];
}

/**
 * The page of `site` at `splat`, the path after the site's base, with or
 * without its outer slashes. An empty or missing `splat` is the site's
 * index page.
 */
export function getPage(site: Site, splat: string | undefined): DocPage | undefined {
  return sites[site].byPath.get((splat ?? "").replaceAll(/^\/+|\/+$/g, ""));
}

/**
 * The docs or design page at a full path such as `/docs/sdk`. Legal pages
 * and other paths give `undefined`.
 */
export function findPage(path: string): DocPage | undefined {
  const [, site, ...rest] = path.split("/");

  return site === "docs" || site === "design" ? getPage(site, rest.join("/")) : undefined;
}

function sourcePage(page: DocPage) {
  const found = sources[page.site].getPage(page.slugs);

  if (!found) throw new Error(`No ${page.site} page at ${page.url}`);

  return found;
}

/**
 * The page as Markdown for agents: a heading with its title and URL, its
 * content, then the usage and props of each component it documents.
 */
export async function pageText(page: DocPage): Promise<string> {
  return [
    `# ${page.title} (${page.url})`,
    await sourcePage(page).data.getText("processed"),
    ...page.docs.map((doc) => docMarkdown(doc)),
  ].join("\n\n");
}

let searchApi: Promise<SearchAPI> | undefined;

function loadSearch(): Promise<SearchAPI> {
  searchApi ??= import("fumadocs-core/search/server").then(({ createSearchAPI }) =>
    createSearchAPI("advanced", {
      indexes: () =>
        Promise.all(
          everyPage().map(async (page) => ({
            id: page.url,
            url: page.url,
            title: page.title,
            description: page.description,
            tag: page.site,
            structuredData: await sourcePage(page).data.structuredData(),
          })),
        ),
    }),
  );

  return searchApi;
}

/**
 * Full-text search over the docs and design pages. Each page is tagged with
 * its site, so a query can ask for `tag: "docs"`. The search engine loads
 * and builds its index on first use.
 */
export const search = {
  /** Answers a search request from the browser's search client. */
  GET: async (request: Request) => (await loadSearch()).GET(request),
  /** Runs a query on the server and resolves to its hits. */
  search: async (...args: Parameters<SearchAPI["search"]>) => (await loadSearch()).search(...args),
};

/** The `/llms.txt` index: each docs and design page, linked to its Markdown. */
export function llmsIndex(): string {
  return [
    "# Nyte",
    ...everyPage().map(
      (page) =>
        `- [${page.title}](${page.markdownUrl})${page.description ? `: ${page.description}` : ""}`,
    ),
  ].join("\n");
}
