import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test } from "vitest";
import type { ExtensionsTool } from "@nyte-ai/sdk/server";
import { serveTools } from "../../src/agents/tools.ts";
import type { Turn } from "../../src/turn.ts";

const TOOLS: ExtensionsTool[] = [
  { name: "shell", description: "Run a command.", input: { properties: {} }, kind: "shell" },
  { name: "read", description: "Read a file.", input: { properties: {} }, kind: "read" },
  {
    name: "delegate",
    description: "Hand work to another agent.",
    input: { properties: { task: { type: "string" } }, required: ["task"] },
    kind: "delegate",
  },
  { name: "codemode_only", description: "For scripts.", input: {}, exposure: "code" },
];

async function connect(url: string, token: string): Promise<Client> {
  const client = new Client({ name: "an-agent", version: "1" });

  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );

  return client;
}

test("an agent is offered only the tools it lacks, calls require the token, and calls run on the turn they arrive in", async () => {
  expect(await serveTools(TOOLS.slice(0, 2))).toBeUndefined();

  const tools = await serveTools(TOOLS);

  expect(tools).toBeDefined();
  if (tools === undefined) return;

  const ran: unknown[] = [];
  const turn: Pick<Turn, "run" | "runTool"> = {
    run: "run_1",
    async runTool(name, input, call) {
      ran.push({ name, input, call });

      return { output: "handed over", outcome: "ok", edits: [{ path: "a.txt", new_text: "a" }] };
    },
  };

  try {
    expect([...tools.names]).toEqual(["delegate"]);
    await expect(connect(tools.url, "not-the-token")).rejects.toThrow();

    const client = await connect(tools.url, tools.token);

    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(["delegate"]);
    expect(await client.callTool({ name: "delegate", arguments: { task: "look" } })).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "No run is going for this tool call." }],
    });

    expect(
      await tools.withTurn(turn, () =>
        client.callTool({ name: "delegate", arguments: { task: "look" } }),
      ),
    ).toMatchObject({ isError: false, content: [{ type: "text", text: "handed over" }] });
    expect(ran).toEqual([{ name: "delegate", input: { task: "look" }, call: "nyte_run_1_1" }]);
    expect(tools.takeEdits()).toEqual([{ path: "a.txt", new_text: "a" }]);
    expect(tools.takeEdits()).toEqual([]);

    await client.close();
  } finally {
    await tools.close();
  }
});
