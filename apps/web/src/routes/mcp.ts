import { createFileRoute } from "@tanstack/react-router";

const handle = async ({ request }: { request: Request }) => {
  const { answerMcp } = await import("~/lib/docs-mcp");

  return answerMcp(request);
};

/** The docs MCP server, which lets agents list, search and read the docs. It loads the server code on the first request. */
export const Route = createFileRoute("/mcp")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      DELETE: handle,
    },
  },
});
