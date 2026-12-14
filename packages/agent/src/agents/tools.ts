import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ChatsToolKind, ChatsWrite, ExtensionsTool } from "@nyte-ai/sdk/server";
import { errorMessage } from "../read.ts";
import type { Turn } from "../turn.ts";
import { VERSION } from "../version.ts";

export const TOOLS_SERVER_NAME = "nyte";

const AGENT_NATIVE_TOOL_KINDS: ReadonlySet<ChatsToolKind> = new Set([
  "read",
  "list",
  "search",
  "edit",
  "shell",
  "fetch",
]);

export interface AgentTools {
  readonly url: string;
  readonly token: string;
  readonly names: ReadonlySet<string>;
  attach(turn: Pick<Turn, "run" | "runTool"> | undefined): void;
  withTurn<Result>(
    turn: Pick<Turn, "run" | "runTool">,
    work: () => Promise<Result>,
  ): Promise<Result>;
  takeEdits(): ChatsWrite[];
  close(): Promise<void>;
}

export async function serveTools(
  tools: readonly ExtensionsTool[],
): Promise<AgentTools | undefined> {
  const servedTools = tools.filter(
    (tool) =>
      tool.exposure !== "code" &&
      !(tool.kind !== undefined && AGENT_NATIVE_TOOL_KINDS.has(tool.kind)),
  );

  if (servedTools.length === 0) return undefined;

  const [{ Server }, { StreamableHTTPServerTransport }, types] = await Promise.all([
    import("@modelcontextprotocol/sdk/server/index.js"),
    import("@modelcontextprotocol/sdk/server/streamableHttp.js"),
    import("@modelcontextprotocol/sdk/types.js"),
  ]);
  const token = randomBytes(24).toString("hex");
  let activeTurn: Pick<Turn, "run" | "runTool"> | undefined;
  let edits: ChatsWrite[] = [];
  let nextCallSeq = 0;

  const handleHttpRequest = async (
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end();

      return;
    }

    if (request.method !== "POST") {
      response.writeHead(405, { allow: "POST" }).end();

      return;
    }

    // WARNING: The SDK refuses a stateless transport used for a second request, so each request gets a server of its own.
    const mcpServer = new Server(
      { name: TOOLS_SERVER_NAME, version: VERSION },
      { capabilities: { tools: {} } },
    );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    mcpServer.setRequestHandler(types.ListToolsRequestSchema, async () => ({
      tools: servedTools.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: { type: "object" as const, ...tool.input },
      })),
    }));

    mcpServer.setRequestHandler(types.CallToolRequestSchema, async ({ params }) => {
      const turn = activeTurn;

      if (turn === undefined) {
        return {
          content: [{ type: "text" as const, text: "No run is going for this tool call." }],
          isError: true,
        };
      }

      try {
        const toolResult = await turn.runTool(
          params.name,
          params.arguments ?? {},
          `nyte_${turn.run}_${++nextCallSeq}`,
        );

        edits.push(...(toolResult.edits ?? []));

        return {
          content: [{ type: "text" as const, text: toolResult.output }],
          isError: toolResult.outcome !== "ok",
        };
      } catch (error) {
        return {
          content: [{ type: "text" as const, text: errorMessage(error) }],
          isError: true,
        };
      }
    });

    response.once("close", () => {
      void transport.close();
      void mcpServer.close();
    });
    await mcpServer.connect(transport);
    await transport.handleRequest(request, response);
  };

  const httpServer = createServer((request, response) => {
    handleHttpRequest(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500).end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(0, "127.0.0.1", () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const address = httpServer.address();

  if (address === null || typeof address === "string") {
    throw new Error("Nyte's tools couldn't be served on this machine's loopback.");
  }

  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    token,
    names: new Set(servedTools.map((tool) => tool.name)),

    attach(turn) {
      activeTurn = turn;
    },

    async withTurn(turn, work) {
      activeTurn = turn;

      try {
        return await work();
      } finally {
        if (activeTurn === turn) activeTurn = undefined;
      }
    },

    takeEdits() {
      const drainedEdits = edits;

      edits = [];

      return drainedEdits;
    },

    async close() {
      activeTurn = undefined;
      const closed = new Promise<void>((resolve) => httpServer.close(() => resolve()));

      httpServer.closeAllConnections();
      await closed;
    },
  };
}
