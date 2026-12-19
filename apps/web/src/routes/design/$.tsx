import { createFileRoute } from "@tanstack/react-router";
import { Suspense } from "react";
import { DesignNotFound } from "~/components/design-site/not-found";
import { DesignPageView } from "~/components/design-site/page";
import { designPublicUrl } from "~/lib/hosts";
import { preloadDesignPage } from "~/components/design-site/mdx";
import { loadPage } from "~/lib/pages";
import { pageHead } from "~/lib/seo";
import { designName, designUrl } from "~/lib/shared";

/** A design site page under `/design`, which design.nyte.sh serves at its root. */
export const Route = createFileRoute("/design/$")({
  loader: async ({ params }) => {
    const page = await loadPage({ data: { site: "design", splat: params._splat } });

    await preloadDesignPage(page);

    return page;
  },
  head: ({ loaderData: page }) =>
    page
      ? pageHead({
          title: page.title,
          site: designName,
          description: page.description,
          image: `${designUrl}${page.imageUrl}`,
          type: "article",
          canonical: designPublicUrl(page.url),
        })
      : {},
  component: DesignPage,
  notFoundComponent: DesignNotFound,
});

function DesignPage() {
  return (
    <Suspense>
      <DesignPageView page={Route.useLoaderData()} />
    </Suspense>
  );
}
