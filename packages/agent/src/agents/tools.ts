import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { ChatsToolKind, ChatsWrite, ExtensionsTool } from "@nyte-ai/sdk/server";
import { errorMessage, nonEmpty, num } from "../read.ts";
import type { ToolPlace, Turn } from "../turn.ts";
import { VERSION } from "../version.ts";
import type { AgentWriter } from "./writer.ts";

/** Namespace used by the MCP server and incoming tool events. */
export const TOOLS_SERVER_NAME = "nyte";

/** Tools whose timeout must fit inside the calling agent’s own timeout. */
export const WAITING_TOOLS: ReadonlySet<string> = new Set(["delegate", "await"]);

const HEARTBEAT_MS = 15_000;

const AGENT_NATIVE_TOOL_KINDS: ReadonlySet<ChatsToolKind> = new Set([
  "read",
  "list",
  "search",
  "edit",
  "shell",
  "fetch",
]);

interface ActiveTurn {
  readonly turn: Pick<Turn, "runTool">;
  readonly writer: Pick<AgentWriter, "locate">;
}

/** A session's local tools and the turn currently allowed to run them. */
export interface AgentTools {
  readonly url: string;
  readonly token: string;
  readonly names: ReadonlySet<string>;
  withTurn<Result>(active: ActiveTurn, work: () => Promise<Result>): Promise<Result>;
  takeEdits(): ChatsWrite[];
  close(): Promise<void>;
}

/** Serves the tools that an external agent lacks on an authenticated loopback connection. */
export async function serveTools(
  tools: readonly ExtensionsTool[],
  maxWaitS?: number,
): Promise<AgentTools | undefined> {
  const servedTools = tools
    .filter(
      (tool) =>
        tool.exposure !== "code" &&
        !(tool.kind !== undefined && AGENT_NATIVE_TOOL_KINDS.has(tool.kind)),
    )
    .toSorted((left, right) => left.name.localeCompare(right.name));

  if (servedTools.length === 0) return undefined;

  const listed = servedTools.map(({ name, title, description, input }) => ({
    name,
    title,
    description,
    inputSchema: { type: "object" as const, ...input },
  }));
  const token = randomBytes(24).toString("hex");
  let activeTurn: ActiveTurn | undefined;
  let edits: ChatsWrite[] = [];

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
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

    mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listed }));
    mcpServer.setRequestHandler(
      CallToolRequestSchema,
      async ({ params }, { signal, sendNotification }) => {
        const active = activeTurn;
        const { name, arguments: input = {}, _meta: meta } = params;

        if (active === undefined) {
          return toolError("No run is going for this tool call.");
        }

        const progressToken = meta?.progressToken;
        let progress = 0;
        // WARNING: OpenCode gives up on a call it hears nothing about for some 6 minutes.
        const heartbeat = setInterval(() => {
          if (progressToken === undefined) return;
          void sendNotification({
            method: "notifications/progress",
            params: { progressToken, progress: ++progress },
          }).catch(() => undefined);
        }, HEARTBEAT_MS);

        try {
          const call = nonEmpty(meta?.["claudecode/toolUseId"]) ?? nonEmpty(meta?.["callId"]);
          const place: ToolPlace | undefined =
            call === undefined
              ? await active.writer.locate(name, input)
              : { kind: "call", id: call };
          const toolResult = await active.turn.runTool(
            name,
            maxWaitS !== undefined && WAITING_TOOLS.has(name)
              ? { ...input, timeout: Math.min(num(input["timeout"]) || maxWaitS, maxWaitS) }
              : input,
            place,
            signal,
          );

          edits.push(...(toolResult.edits ?? []));

          return {
            content: [{ type: "text" as const, text: toolResult.output }],
            isError: toolResult.outcome !== "ok",
          };
        } catch (error) {
          return toolError(errorMessage(error));
        } finally {
          clearInterval(heartbeat);
        }
      },
    );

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

    async withTurn(active, work) {
      activeTurn = active;

      try {
        return await work();
      } finally {
        if (activeTurn === active) activeTurn = undefined;
      }
    },

    takeEdits() {
      const previous = edits;
      edits = [];
      return previous;
    },

    async close() {
      activeTurn = undefined;
      const closed = new Promise<void>((resolve) => httpServer.close(() => resolve()));

      httpServer.closeAllConnections();
      await closed;
    },
  };
}

function toolError(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}
