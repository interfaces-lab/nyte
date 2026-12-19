import { createFileRoute } from "@tanstack/react-router";
import { fixed } from "~/lib/cache";
import { llmsIndex } from "~/lib/docs";

/** The index of every docs and design page, each linked to its Markdown, for agents. */
export const Route = createFileRoute("/llms.txt")({
  server: { handlers: { GET: () => new Response(llmsIndex(), { headers: fixed }) } },
});
