import { createFileRoute } from "@tanstack/react-router";
import { fixed } from "~/lib/cache";
import { search } from "~/lib/docs";

export const Route = createFileRoute("/api/search")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const response = await search.GET(request);

        response.headers.set("Cache-Control", fixed["Cache-Control"]);

        return response;
      },
    },
  },
});
