import { createFileRoute } from "@tanstack/react-router";
import { search } from "~/lib/docs";

export const Route = createFileRoute("/api/search")({
  server: { handlers: { GET: ({ request }) => search.GET(request) } },
});
