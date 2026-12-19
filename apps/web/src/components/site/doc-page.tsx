import { use } from "react";
import { mdxComponents } from "~/components/mdx";
import { pageContent } from "~/lib/content";
import type { DocPage } from "~/lib/docs";
import { DocArticle } from "./article";

/**
 * A docs or legal page: its section, title, description, table of contents
 * and MDX content. It suspends until the page's content loads.
 */
export function DocPageView({ page }: { page: DocPage }) {
  const content = pageContent(page);

  return (
    <DocArticle
      eyebrow={page.section === page.title ? undefined : page.section}
      title={page.title}
      lede={page.description}
      toc={use(content.load()).toc}
      previous={page.previous}
      next={page.next}
    >
      <content.body components={mdxComponents} />
    </DocArticle>
  );
}
