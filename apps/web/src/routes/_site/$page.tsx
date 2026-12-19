import { createFileRoute } from "@tanstack/react-router";
import { Suspense } from "react";
import { DocPageView } from "~/components/site/doc-page";
import { DocFrame } from "~/components/site/frame";
import { pageContent } from "~/lib/content";
import { loadPage, useNav } from "~/lib/pages";
import { pageHead } from "~/lib/seo";
import { siteUrl } from "~/lib/shared";

/** A legal page, such as `/privacy` or `/terms`, in the site frame with the legal sidebar. */
export const Route = createFileRoute("/_site/$page")({
  loader: async ({ params }) => {
    const page = await loadPage({ data: { site: "legal", splat: params.page } });

    await pageContent(page).preload();

    return page;
  },
  head: ({ loaderData: page }) =>
    page
      ? pageHead({
          title: page.title,
          description: page.description,
          canonical: `${siteUrl}${page.url}`,
        })
      : {},
  component: LegalPage,
});

function LegalPage() {
  return (
    <DocFrame sections={useNav().legal}>
      <Suspense>
        <DocPageView page={Route.useLoaderData()} />
      </Suspense>
    </DocFrame>
  );
}
