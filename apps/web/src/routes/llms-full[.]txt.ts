import { createFileRoute } from "@tanstack/react-router";
import { fixed } from "~/lib/cache";
import { everyPage, pageText } from "~/lib/docs";

let full: Promise<string> | undefined;

/** Every docs and design page as one Markdown file, for agents. It builds the file once per server. */
export const Route = createFileRoute("/llms-full.txt")({
  server: {
    handlers: {
      GET: async () => {
        full ??= Promise.all(everyPage().map(pageText)).then((pages) => pages.join("\n\n"));
        return new Response(await full, { headers: fixed });
      },
    },
  },
});
