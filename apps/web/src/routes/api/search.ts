import { createFileRoute } from "@tanstack/react-router";
import type { createSearchAPI } from "fumadocs-core/search/server";
import { searchIndexes } from "~/lib/docs";

type SearchApi = ReturnType<typeof createSearchAPI>;

let searchPromise: Promise<SearchApi> | undefined;

function getSearch(): Promise<SearchApi> {
  searchPromise ??= import("fumadocs-core/search/server").then(({ createSearchAPI: create }) =>
    create("advanced", { indexes: searchIndexes }),
  );

  return searchPromise;
}

export const Route = createFileRoute("/api/search")({
  server: {
    handlers: {
      GET: async ({ request }) => (await getSearch()).GET(request),
    },
  },
});
