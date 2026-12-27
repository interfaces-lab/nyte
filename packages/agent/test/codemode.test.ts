import { randomUUIDv7 } from "node:crypto";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, expect, test } from "vitest";
import { extensionHost } from "@nyte-ai/sdk/server";
import type { ChatsMessage, ChatsStep, IdChat, IdRun, Server } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { codemodeExtension } from "../src/extensions/codemode.ts";
import type { Namespaces } from "../src/extensions/codemode.ts";
import { followMcp } from "../src/extensions/mcp.ts";

interface Harness {
  readonly rig: TestServer;
  readonly engine: Server;
  readonly hosted: Promise<unknown>;
}

const stopping = new AbortController();

let harness: Harness | undefined;

function active(): Harness {
  if (harness === undefined) throw new Error("Test server did not start.");

  return harness;
}

beforeAll(async () => {
  const rig = await startServer();
  const namespaces: Namespaces = new Map();
  const host = extensionHost([codemodeExtension(namespaces)]);
  const worker = dial(rig.engineSocket, { extension: host.service });
  const hosted = Promise.all([
    host.register(worker, stopping.signal),
    followMcp(worker, host, "test", stopping.signal, namespaces).catch(() => undefined),
  ]).finally(() => worker.close());

  await rig.server.call("mcp.add", {
    name: "fake",
    command: process.execPath,
    args: [join(import.meta.dirname, "fixtures", "fake-mcp-server.mjs")],
  });

  harness = { rig, engine: dial(rig.engineSocket), hosted };

  for await (const { servers } of rig.server.watch("mcp.watch", {}, { signal: stopping.signal })) {
    if (servers[0]?.state === "connected") break;
  }
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  if (harness === undefined) return;
  await harness.hosted;
  harness.engine.close();
  await harness.rig.stop();
});

interface Ran {
  readonly chat: IdChat;
  readonly run: IdRun;
  readonly result: ChatsMessage;
  readonly step: ChatsStep;
  readonly prompt: readonly string[];
}

async function script(
  code: string,
  during?: (chat: IdChat, run: IdRun) => Promise<void>,
): Promise<Ran> {
  const { rig, engine } = active();
  const chat: IdChat = `chat_${randomUUIDv7()}`;

  await rig.server.call("chats.create", { id: chat });
  await rig.server.call("chats.send", { chat, id: `entry_${randomUUIDv7()}`, text: "go" });

  const claim = new AbortController();

  try {
    for await (const claimed of engine.watch(
      "runs.claim",
      { wait: true },
      { signal: claim.signal },
    )) {
      const run = claimed.run.id;

      try {
        await engine.call("runs.append", {
          run,
          id: `entry_${randomUUIDv7()}`,
          parts: [{ type: "tool_call", id: "c1", name: "codemode", input: { code } }],
        });

        const called = engine.call("tools.call", { run, call: "c1" });

        await during?.(chat, run);
        const { entry } = await called;
        const read = await rig.server.call("chats.read", { chat });
        const turn = read.turns?.[0]?.id ?? "";
        const { steps } = await rig.server.call("work.list", { chat, turn });
        const step = steps.find((held) => held.key === "call:c1");

        if (step === undefined) throw new Error("work.list has no step for the script.");

        const prompt = (claimed.instructions?.sections ?? []).map(
          (section) => `${section.id}: ${section.text}`,
        );

        return { chat, run, result: entry.message, step, prompt };
      } finally {
        await engine.call("runs.finish", { run }).catch(() => undefined);
      }
    }
  } finally {
    claim.abort();
  }

  throw new Error("runs.claim ended without a run.");
}

const text = (message: ChatsMessage): string =>
  message.parts.map((part) => part.text ?? "").join("");

test("a script calls a server tool and an MCP tool, and its step shows both calls", async () => {
  const { result, step } = await script(`
    const said = await tools.shell({ command: "printf one" });
    const echoed = await tools.mcp__fake__echo_back({ text: "two" });
    return said + " " + echoed;
  `);

  expect(result.outcome).toBe("ok");
  expect(text(result)).toBe("one echo: two");
  expect(step.tool).toEqual({ kind: "script", title: "Script", extension: "codemode" });
  expect(step.calls).toMatchObject([
    {
      id: "c1:0",
      name: "shell",
      label: "$ printf one",
      tool: { kind: "shell", title: "Shell" },
      outcome: "ok",
    },
    {
      id: "c1:1",
      name: "mcp__fake__echo_back",
      tool: { kind: "read", title: "Echo-Back", extension: "mcp__fake" },
      input: { text: "two" },
      outcome: "ok",
    },
  ]);
  expect(result.calls?.map((call) => call.text)).toEqual(["one", "echo: two"]);
});

test("a codemode MCP server's tools are for scripts only, which find them by its name", async () => {
  const { tools } = await active().engine.call("tools.list", {});

  expect(tools.find((tool) => tool.name === "mcp__fake__echo_back")?.exposure).toBe("code");
  expect(tools.find((tool) => tool.name === "codemode")?.execution_mode).toBe("sequential");

  const { result, prompt } = await script(`
    let refused = "";
    try { await tools.codemode({ code: "return 1" }); } catch (error) { refused = error.message; }
    return {
      api: await api("fake"),
      found: (await searchTools("echo", { namespace: "fake" })).map((tool) => tool.name),
      server: await describeNamespace("fake"),
      listed: ALL_TOOLS.some((tool) => tool.name === "codemode"),
      refused,
    };
  `);
  const answer: unknown = JSON.parse(text(result));

  expect(answer).toMatchObject({
    api: expect.stringContaining("mcp__fake__echo_back"),
    found: ["mcp__fake__echo_back"],
    server: {
      name: "mcp__fake",
      instructions: expect.stringContaining("Fake tools that echo for tests."),
      tools: ["mcp__fake__echo_back"],
    },
    listed: false,
    refused: expect.stringMatching(/codemode/u),
  });
  expect(prompt.filter((section) => /mcp|codemode/u.test(section))).toEqual([
    "mcp/servers: MCP servers. Call the tools of `codemode` servers from codemode scripts.\n- fake (codemode): Fake tools that echo for tests.",
  ]);
});

test("a nested call that fails rejects in the script, which names the calls it made when it fails too", async () => {
  const caught = await script(`
    try {
      await tools.shell({ command: "echo bad; exit 3" });
    } catch (error) {
      return "caught: " + error.message;
    }
  `);

  expect(caught.result.outcome).toBe("ok");
  expect(text(caught.result)).toMatch(/^caught: bad\nExit code 3/u);
  expect(caught.step.calls).toMatchObject([
    { name: "shell", outcome: "error", text: expect.stringContaining("Exit code 3") },
  ]);

  const failed = await script(`
    await tools.shell({ command: "printf fine" });
    await tools.shell({ command: "exit 4" });
  `);

  expect(failed.result.outcome).toBe("error");
  expect(text(failed.result)).toContain(
    "Tool calls made before the failure (not undone): shell (ok), shell (error).",
  );
  expect(failed.step.calls?.map((call) => call.outcome)).toEqual(["ok", "error"]);
});

test("Stop ends a spinning script while the worker keeps answering, and a deadline ends one too", async () => {
  const { rig, engine } = active();
  const stopped = await script(
    `await tools.shell({ command: "true" }); while (true) {}`,
    async (chat, run) => {
      const read = await rig.server.call("chats.read", { chat });
      const turn = read.turns?.[0]?.id ?? "";

      const watched = new AbortController();

      for await (const { steps } of rig.server.watch(
        "work.watch",
        { chat, turn },
        { signal: watched.signal },
      )) {
        if (steps[0]?.calls?.[0]?.outcome === "ok") break;
      }
      watched.abort();
      expect((await engine.call("tools.list", {})).tools.length).toBeGreaterThan(0);
      await rig.server.call("runs.stop", { chat, run });
    },
  );

  expect(stopped.result.outcome).toBe("stopped");
  expect(stopped.step.calls).toMatchObject([{ name: "shell", outcome: "ok" }]);

  const late = await script(`// @options: {"timeout_ms": 50}\nwhile (true) {}`);

  expect(late.result.outcome).toBe("error");
  expect(text(late.result)).toMatch(/timed out after 50 ms/u);
});
