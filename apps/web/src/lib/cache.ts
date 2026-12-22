import type { AnyRouteMatch } from "@tanstack/react-router";

export const fixed = { "Cache-Control": "public, max-age=0, s-maxage=31536000" };

export const hourly = {
  "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
};

export function cachedPage(cache: Record<string, string>) {
  return ({ matches }: { readonly matches: readonly AnyRouteMatch[] }) =>
    matches.every((match) => match.status === "success" && match._notFound !== true)
      ? cache
      : undefined;
}
