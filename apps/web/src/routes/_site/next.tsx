import { createFileRoute } from "@tanstack/react-router";
import { SitePage } from "~/components/landing/site/page";
import { pageHead } from "~/lib/seo";

/** A draft of the next landing page at `/next`, built from Rex's cards. Search engines are told not to index it. */
export const Route = createFileRoute("/_site/next")({
  head: () => {
    const head = pageHead({ title: "Nyte" });
    return { ...head, meta: [...head.meta, { name: "robots", content: "noindex, nofollow" }] };
  },
  component: SitePage,
});
