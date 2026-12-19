import { createFileRoute } from "@tanstack/react-router";
import { DesignLanding } from "~/components/design-site/landing";
import { loadPage } from "~/lib/pages";
import { pageHead } from "~/lib/seo";
import { designName, designUrl } from "~/lib/shared";

/** The design site landing page. */
export const Route = createFileRoute("/design/")({
  loader: () => loadPage({ data: { site: "design", splat: "" } }),
  head: ({ loaderData: page }) =>
    pageHead({
      title: designName,
      site: designName,
      description: page?.description,
      image: page && `${designUrl}${page.imageUrl}`,
      type: "website",
      canonical: designUrl,
    }),
  component: DesignHome,
});

function DesignHome() {
  return <DesignLanding title={Route.useLoaderData().title} />;
}
