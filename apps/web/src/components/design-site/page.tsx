import { Icon } from "@nyte-ai/ui/icon";
import { Link } from "@tanstack/react-router";
import { pageContent } from "~/lib/content";
import type { DocPage, NavItem } from "~/lib/docs";
import { ComponentDocs } from "./component-docs";
import { designMdxComponents } from "./mdx";
import { DesignMain } from "./shell";

/**
 * A design page: its title, its MDX content, the usage and props of the
 * components it documents, and links to the pages before and after it. Its
 * content loads on demand, so render it inside `Suspense`.
 */
export function DesignPageView({ page }: { page: DocPage }) {
  const content = pageContent(page);

  return (
    <DesignMain>
      <div className="design-page">
        <h1 className="design-title">{page.title}</h1>
        <hr className="design-rule" />
        <article className="design-article doc-prose">
          <content.body components={designMdxComponents} />
          <ComponentDocs docs={page.docs} />
        </article>
        {page.previous || page.next ? (
          <>
            <hr className="design-rule" />
            <nav className="design-pager" aria-label="Pages">
              <PagerLink target={page.previous} dir="previous" />
              <PagerLink target={page.next} dir="next" />
            </nav>
          </>
        ) : null}
      </div>
    </DesignMain>
  );
}

function PagerLink({ target, dir }: { target?: NavItem; dir: "previous" | "next" }) {
  if (!target) return <span />;

  return (
    <Link to={target.href} className="design-pager-link" data-dir={dir}>
      <Icon name={dir === "previous" ? "arrow-left" : "arrow-right"} size="md" />
      <span className="design-pager-text">
        <span className="design-pager-dir">{dir === "previous" ? "Previous" : "Next"}</span>
        <span className="design-pager-title">{target.title}</span>
      </span>
    </Link>
  );
}
