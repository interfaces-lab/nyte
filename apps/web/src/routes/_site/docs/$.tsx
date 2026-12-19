import { createFileRoute } from "@tanstack/react-router";
import { Suspense } from "react";
import { DocPageView } from "~/components/site/doc-page";
import { DocFrame } from "~/components/site/frame";
import { pageContent } from "~/lib/content";
import { loadPage, useNav } from "~/lib/pages";
import { pageHead } from "~/lib/seo";

/** A docs page under `/docs`. The loader fetches the page and its compiled content before it renders. */
export const Route = createFileRoute("/_site/docs/$")({
  loader: async ({ params }) => {
    const page = await loadPage({ data: { site: "docs", splat: params._splat } });

    await pageContent(page).preload();

    return page;
  },
  head: ({ loaderData: page }) =>
    page
      ? pageHead({
          title: page.title,
          description: page.description,
          image: page.imageUrl,
          type: "article",
        })
      : {},
  component: DocsPage,
});

function DocsPage() {
  return (
    <DocFrame sections={useNav().docs}>
      <Suspense>
        <DocPageView page={Route.useLoaderData()} />
      </Suspense>
    </DocFrame>
  );
}
