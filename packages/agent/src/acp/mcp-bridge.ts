import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server as HttpServer, ServerResponse } from "node:http";
import type { ApiJSONObject, ExtensionsTool, ChatsWrite } from "@nyte-ai/sdk/server";
import type { Turn } from "../turn.ts";
import { readRecord, readString } from "./protocol.ts";
import type { AcpMcpHttpServer } from "./protocol.ts";

const MCP_PROTOCOL_VERSION = "2025-03-26";
const MAX_BODY_BYTES = 4 * 1024 * 1024;

export interface McpBridge {
  readonly serverConfig: AcpMcpHttpServer;
  setActiveTurn(turn: Turn | undefined): void;
  takeRecordedEdits(): ChatsWrite[];
  close(): Promise<void>;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    bytes += buf.length;
    if (bytes > MAX_BODY_BYTES) throw new Error("MCP request body too large.");
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks, bytes).toString("utf8").trim();
  if (text.length === 0) return undefined;
  return JSON.parse(text);
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function stripToolSummary(input: Record<string, unknown>): ApiJSONObject {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === "toolSummary") continue;
    cleaned[key] = value;
  }
  return cleaned;
}

export async function createMcpBridge(options: {
  readonly name?: string;
  readonly tools: readonly ExtensionsTool[];
}): Promise<McpBridge> {
  const serverName = options.name ?? "nyte";
  const token = randomBytes(24).toString("hex");
  let activeTurn: Turn | undefined;
  let recordedEdits: ChatsWrite[] = [];

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401).end();
      return;
    }

    if (req.method === "GET" || req.method === "DELETE") {
      res.writeHead(204).end();
      return;
    }

    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }

    let rawBody: unknown;
    try {
      rawBody = await readJsonBody(req);
    } catch {
      writeJson(res, 400, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32_700, message: "Invalid JSON." },
      });
      return;
    }

    const body = readRecord(rawBody);
    if (body === undefined) {
      writeJson(res, 400, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32_600, message: "Invalid JSON-RPC request." },
      });
      return;
    }

    const id = body.id;
    const method = readString(body.method);
    const hasId = typeof id === "string" || typeof id === "number";

    if (method === "notifications/initialized" || !hasId) {
      res.writeHead(202).end();
      return;
    }

    if (method === "initialize") {
      writeJson(res, 200, {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: serverName, version: "1.0.0" },
        },
      });
      return;
    }

    if (method === "tools/list") {
      writeJson(res, 200, {
        jsonrpc: "2.0",
        id,
        result: {
          tools: options.tools
            .filter((tool) => tool.exposure !== "code")
            .map((tool) => ({
              name: tool.name,
              description: tool.description,
              inputSchema: tool.input,
            })),
        },
      });
      return;
    }

    if (method === "tools/call") {
      const params = readRecord(body.params);
      const toolName = readString(params?.name);
      const rawArgs = readRecord(params?.arguments) ?? {};

      if (toolName === undefined || toolName.length === 0) {
        writeJson(res, 200, {
          jsonrpc: "2.0",
          id,
          error: { code: -32_602, message: "Missing tool name." },
        });
        return;
      }

      const turn = activeTurn;
      if (turn === undefined) {
        writeJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: "No active Nyte run for this tool call." }],
            isError: true,
          },
        });
        return;
      }

      try {
        const result = await turn.runTool(
          toolName,
          stripToolSummary(rawArgs),
          typeof id === "string" || typeof id === "number" ? `mcp_${String(id)}` : undefined,
        );
        if (result.edits && result.edits.length > 0) {
          recordedEdits.push(...result.edits);
        }
        writeJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: result.output }],
            isError: result.outcome !== "ok",
          },
        });
      } catch (error) {
        writeJson(res, 200, {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              { type: "text", text: error instanceof Error ? error.message : String(error) },
            ],
            isError: true,
          },
        });
      }
      return;
    }

    writeJson(res, 200, {
      jsonrpc: "2.0",
      id,
      error: { code: -32_601, message: `Unknown MCP method ${String(method)}.` },
    });
  };

  const httpServer: HttpServer = createServer((req, res) => {
    void handleRequest(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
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
    httpServer.close();
    throw new Error("Could not bind loopback MCP bridge.");
  }

  return {
    serverConfig: {
      type: "http",
      name: serverName,
      url: `http://127.0.0.1:${address.port}/mcp`,
      headers: [{ name: "Authorization", value: `Bearer ${token}` }],
    },
    setActiveTurn(turn) {
      activeTurn = turn;
    },
    takeRecordedEdits() {
      const taken = recordedEdits;
      recordedEdits = [];
      return taken;
    },
    async close() {
      activeTurn = undefined;
      const closed = new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
      httpServer.closeAllConnections();
      await closed;
    },
  };
}
