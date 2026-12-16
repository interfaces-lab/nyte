import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import type { MDXComponents } from "mdx/types";
import { Link } from "@tanstack/react-router";
import type { ComponentProps } from "react";
import { CodeFrame } from "~/components/site/code-frame";
import { splitHref } from "~/lib/href";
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

/** The components every page's MDX can use. Design pages add theirs in `design-site/mdx.tsx`. */
export const mdxComponents = {
  a: Anchor,
  pre: CodeFrame,
  table: ScrollTable,
  DesktopDownload,
  PlatformIcon,
} satisfies MDXComponents;
