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
  { name: "alpha", description: "First.", input: {} },
  { name: "codemode_only", description: "For scripts.", input: {}, exposure: "code" },
];

const writer = { locate: async () => ({ kind: "call" as const, id: "call_1" }) };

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
  const turn: Pick<Turn, "runTool"> = {
    async runTool(name, input, place) {
      ran.push({ name, input, place });

      return { output: "handed over", outcome: "ok", edits: [{ path: "a.txt", new_text: "a" }] };
    },
  };

  try {
    expect([...tools.names]).toEqual(["alpha", "delegate"]);
    await expect(connect(tools.url, "not-the-token")).rejects.toThrow();

    const client = await connect(tools.url, tools.token);

    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual([
      "alpha",
      "delegate",
    ]);
    expect(await client.callTool({ name: "delegate", arguments: { task: "look" } })).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "No run is going for this tool call." }],
    });

    expect(
      await tools.withTurn({ turn, writer }, () =>
        client.callTool({ name: "delegate", arguments: { task: "look" } }),
      ),
    ).toMatchObject({ isError: false, content: [{ type: "text", text: "handed over" }] });
    expect(ran).toEqual([
      { name: "delegate", input: { task: "look" }, place: { kind: "call", id: "call_1" } },
    ]);
    expect(tools.takeEdits()).toEqual([{ path: "a.txt", new_text: "a" }]);
    expect(tools.takeEdits()).toEqual([]);

    await client.close();
  } finally {
    await tools.close();
  }
});

test("a call that waits on an agent is answered before its client gives up, and one the client drops is canceled", async () => {
  const tools = await serveTools(TOOLS, 165);

  if (tools === undefined) throw new Error("No tools were served.");
  const waits: unknown[] = [];
  const running = Promise.withResolvers<void>();
  const canceled = Promise.withResolvers<void>();
  const turn: Pick<Turn, "runTool"> = {
    async runTool(_name, input, _place, signal) {
      waits.push(input["timeout"]);
      if (input["task"] !== "wait") return { output: "", outcome: "ok" };
      signal.addEventListener("abort", () => canceled.resolve());
      running.resolve();
      await canceled.promise;

      return { output: "", outcome: "stopped" };
    },
  };

  try {
    const client = await connect(tools.url, tools.token);

    await tools.withTurn({ turn, writer }, async () => {
      for (const timeout of [undefined, 30, 9000]) {
        await client.callTool({ name: "delegate", arguments: { task: "look", timeout } });
      }
      const waiting = client
        .callTool({ name: "delegate", arguments: { task: "wait" } })
        .catch(() => undefined);

      await running.promise;
      await client.close();
      await canceled.promise;
      await waiting;
    });
  } finally {
    await tools.close();
  }

  expect(waits).toEqual([165, 30, 165, 165]);
});
