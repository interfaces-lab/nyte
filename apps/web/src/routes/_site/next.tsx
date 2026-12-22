import { createFileRoute } from "@tanstack/react-router";
import { SitePage } from "~/components/landing/site/page";
import { pageHead } from "~/lib/seo";

export const Route = createFileRoute("/_site/next")({
  head: () => {
    const head = pageHead({ title: "Nyte" });
    return { ...head, meta: [...head.meta, { name: "robots", content: "noindex, nofollow" }] };
  },
  component: SitePage,
});
