/**
 * Headers for a response that only a deploy changes. Browsers check back
 * each time; the CDN, whose cache each deploy starts afresh, keeps it.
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
