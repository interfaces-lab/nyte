import type { AnyRouteMatch } from "@tanstack/react-router";

/**
 * Headers for a response that only a deploy changes. Browsers check back
 * each time. The CDN keeps it until the next deploy empties its cache.
 */
export const fixed = { "Cache-Control": "public, max-age=0, s-maxage=31536000" };

/**
 * Headers for a page that shows the latest Mac release, which can change
 * between deploys. The CDN keeps it for an hour, then serves it while it
 * fetches a fresh copy.
 */
export const hourly = {
  "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
};

/**
 * A route's `headers` that send `cache` only when every route of the page
 * rendered, so the CDN never keeps a not-found or error page.
 */
export function cachedPage(cache: Record<string, string>) {
  return ({ matches }: { readonly matches: readonly AnyRouteMatch[] }) =>
    matches.every((match) => match.status === "success" && match._notFound !== true)
      ? cache
      : undefined;
}
