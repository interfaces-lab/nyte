import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ChatsToolKind, ChatsWrite, ExtensionsTool } from "@nyte-ai/sdk/server";
import type { Turn } from "../turn.ts";
import { VERSION } from "../version.ts";

/** The name agents know Nyte's MCP server by. A tool `x` reaches most of them as `mcp__nyte__x`. */
export const TOOLS_SERVER_NAME = "nyte";

const AGENTS_OWN: ReadonlySet<ChatsToolKind> = new Set([
  "read",
  "list",
  "search",
  "edit",
  "shell",
  "fetch",
]);

/** Nyte's tools as an MCP server on this machine's loopback, for one agent session. */
export interface AgentTools {
  /** The streamable HTTP address, which only this machine reaches. */
  readonly url: string;
  /** The bearer token every request must carry. */
  readonly token: string;
  /** Whether there is any tool to offer. An agent isn't given a server with none. */
  readonly offered: boolean;
  /** Says which run the agent's calls belong to, or that no run is going. */
  attach(turn: Pick<Turn, "run" | "runTool"> | undefined): void;
  /** What the tools called since the last take wrote to files. */
  takeEdits(): ChatsWrite[];
  close(): Promise<void>;
}

/** The tools Nyte adds to an agent: the server's and the extensions', less the kinds it has. */
export function addedTools(tools: readonly ExtensionsTool[]): ExtensionsTool[] {
  return tools.filter(
    (tool) => tool.exposure !== "code" && !(tool.kind !== undefined && AGENTS_OWN.has(tool.kind)),
  );
}

/**
 * Serves `tools` over MCP. Each call runs on the server as a tool of the attached run, so it is
 * recorded and stopped with the run like any other.
 */
export async function serveTools(tools: readonly ExtensionsTool[]): Promise<AgentTools> {
  const [{ Server }, { StreamableHTTPServerTransport }, types] = await Promise.all([
    import("@modelcontextprotocol/sdk/server/index.js"),
    import("@modelcontextprotocol/sdk/server/streamableHttp.js"),
    import("@modelcontextprotocol/sdk/types.js"),
  ]);
  const token = randomBytes(24).toString("hex");
  const offered = addedTools(tools);
  let attached: Pick<Turn, "run" | "runTool"> | undefined;
  let edits: ChatsWrite[] = [];
  let calls = 0;

  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end();

      return;
    }

    if (request.method !== "POST") {
      response.writeHead(405, { allow: "POST" }).end();

      return;
    }

    // WARNING: The SDK refuses a stateless transport used for a second request, so each request gets a server of its own.
    const server = new Server(
      { name: TOOLS_SERVER_NAME, version: VERSION },
      { capabilities: { tools: {} } },
    );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    server.setRequestHandler(types.ListToolsRequestSchema, async () => ({
      tools: offered.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: { type: "object" as const, ...tool.input },
      })),
    }));

    server.setRequestHandler(types.CallToolRequestSchema, async ({ params }) => {
      const turn = attached;

      if (turn === undefined) {
        return {
          content: [{ type: "text" as const, text: "No run is going for this tool call." }],
          isError: true,
        };
      }

      try {
        const ran = await turn.runTool(
          params.name,
          params.arguments ?? {},
          `nyte_${turn.run}_${++calls}`,
        );

        edits.push(...(ran.edits ?? []));

        return {
          content: [{ type: "text" as const, text: ran.output }],
          isError: ran.outcome !== "ok",
        };
      } catch (error) {
        return {
          content: [
            { type: "text" as const, text: error instanceof Error ? error.message : String(error) },
          ],
          isError: true,
        };
      }
    });

    response.once("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(request, response);
  };

  const http = createServer((request, response) => {
    answer(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500).end();
    });
  });

  await new Promise<void>((listening, failed) => {
    http.once("error", failed);
    http.listen(0, "127.0.0.1", () => {
      http.off("error", failed);
      listening();
    });
  });

  const address = http.address();

  if (address === null || typeof address === "string") {
    http.close();

    throw new Error("Nyte's tools couldn't be served on this machine's loopback.");
  }

  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    token,
    offered: offered.length > 0,

    attach(turn) {
      attached = turn;
    },

    takeEdits() {
      const taken = edits;

      edits = [];

      return taken;
    },

    async close() {
      attached = undefined;
      const closed = new Promise<void>((done) => http.close(() => done()));

      http.closeAllConnections();
      await closed;
    },
  };
}
