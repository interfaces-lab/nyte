import { appName, siteUrl } from "./shared";

interface PageMeta {
  title?: string;
  site?: string;
  description?: string;
  image?: string;
  type?: "website" | "article";
  canonical?: string;
}

/**
 * A route's `head` for a page: its title, description, Open Graph and
 * Twitter tags, and canonical link. The title reads "Page · Site" unless the
 * page is the site's own home. A relative `image` resolves against the site URL.
 */
export function pageHead(page: PageMeta) {
  const site = page.site ?? appName;
  const title = page.title && page.title !== site ? `${page.title} · ${site}` : page.title;
  const image = page.image ? new URL(page.image, siteUrl).href : undefined;

  return {
    meta: [
      ...(title ? [{ title }, { property: "og:title", content: page.title }] : []),
      ...(page.title ? [{ name: "twitter:title", content: page.title }] : []),
      ...(page.description
        ? [
            { name: "description", content: page.description },
            { property: "og:description", content: page.description },
            { name: "twitter:description", content: page.description },
          ]
        : []),
      ...(page.type ? [{ property: "og:type", content: page.type }] : []),
      ...(image
        ? [
            { property: "og:image", content: image },
            { name: "twitter:image", content: image },
          ]
        : []),
    ],
    links: page.canonical ? [{ rel: "canonical", href: page.canonical }] : [],
  };
}
