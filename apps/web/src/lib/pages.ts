import { getRouteApi, notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import type { Site } from "./content";
import { designNav, docsNav, getPage, legalNav } from "./docs";

/** The page of `site` at `splat`. It throws a not-found error when there is none. */
export const loadPage = createServerFn({ method: "GET" })
  .validator((input: { site: Site; splat: string | undefined }) => input)
  .handler(({ data }) => {
    const page = getPage(data.site, data.splat);

    if (!page) throw notFound();

    return page;
  });

/** The sidebar sections of the docs, the design site and the legal pages. */
export const loadNav = createServerFn({ method: "GET" }).handler(() => ({
  docs: docsNav,
  design: designNav,
  legal: legalNav,
}));

const root = getRouteApi("__root__");

/** The sidebar sections that the root route loaded with `loadNav`. */
export function useNav() {
  return root.useLoaderData();
}
