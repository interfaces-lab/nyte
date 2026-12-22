import { createFileRoute } from "@tanstack/react-router";
import { fixed } from "~/lib/cache";
import { llmsIndex } from "~/lib/docs";

export const Route = createFileRoute("/llms.txt")({
  server: { handlers: { GET: () => new Response(llmsIndex(), { headers: fixed }) } },
});
