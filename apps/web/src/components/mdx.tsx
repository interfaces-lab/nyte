import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import type { MDXComponents } from "mdx/types";
import { Link } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import { CodeFrame } from "~/components/site/code-frame";
import { pageContent } from "~/lib/content";
import type { DocPage } from "~/lib/docs";
import { splitHref } from "~/lib/href";
import { loadDemo } from "~/components/components/example";
import { componentsMdxComponents } from "~/components/components/mdx";
import { foundationsMdxComponents } from "~/components/design/mdx";
import { fieldTripsMdxComponents } from "~/components/field-trips/mdx";
import { DesktopDownload, PlatformIcon } from "~/components/mdx/install";

function Anchor({ href = "", className, ...rest }: ComponentProps<"a">) {
  const scopedClass = [props(intent.primary).className, className].filter(Boolean).join(" ");
  if (href.startsWith("#") || href.startsWith("mailto:")) {
    return <a href={href} {...rest} className={scopedClass} />;
  }
  if (href.startsWith("/")) return <Link {...splitHref(href)} {...rest} className={scopedClass} />;
  return <a href={href} rel="noreferrer" target="_blank" {...rest} className={scopedClass} />;
}

function ScrollTable(props: ComponentProps<"table">) {
  return (
    <div className="doc-table-scroll">
      <table {...props} />
    </div>
  );
}

export const mdxComponents = {
  a: Anchor,
  pre: CodeFrame,
  table: ScrollTable,
  ...componentsMdxComponents,
  ...foundationsMdxComponents,
  ...fieldTripsMdxComponents,
  DesktopDownload,
  PlatformIcon,
} satisfies MDXComponents;

declare global {
  type MDXProvidedComponents = typeof mdxComponents;
}

/** Loads a page's content and the demos it shows, so the page renders without suspending. */
export async function preloadPage(page: DocPage): Promise<void> {
  const { examples } = (await pageContent(page).load())._exports;

  if (Array.isArray(examples)) await Promise.all(examples.map(loadDemo));
}
