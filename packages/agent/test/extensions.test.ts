import { randomUUIDv7 } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, expect, test } from "vitest";
import { extensionHost } from "@nyte-ai/sdk/server";
import type { ActivityRecord, ChatsMessage, IdChat, IdRun, Server } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { browserExtension } from "../src/extensions/browser.ts";
import { canvasExtension } from "../src/extensions/canvas.ts";
import { followMcp } from "../src/extensions/mcp.ts";
import { secretsExtension } from "../src/extensions/secrets.ts";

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

  const host = extensionHost([browserExtension(), canvasExtension(), secretsExtension()]);
  const worker = dial(rig.engineSocket, { extension: host.service });
  const engine = dial(rig.engineSocket);
  const hosted = Promise.all([
    host.register(worker, stopping.signal),
    followMcp(worker, host, "test", stopping.signal).catch(() => undefined),
  ]).finally(() => worker.close());

  harness = { rig, engine, hosted };
}, SERVER_START_MS);

afterAll(async () => {
  stopping.abort();
  if (harness === undefined) return;
  await harness.hosted;
  harness.engine.close();
  await harness.rig.stop();
});

async function toolNames(): Promise<string[]> {
  const { tools } = await active().engine.call("tools.list", {});

  return tools.flatMap((tool) => (tool.extension === undefined ? [] : [tool.name]));
}

async function whileAnsweringSecret<T>(
  act: { readonly action: string } | { readonly text: string; readonly days?: number },
  run: () => Promise<T>,
): Promise<{ readonly record: ActivityRecord; readonly value: T }> {
  const { rig } = active();
  const watch = new AbortController();
  const signal = AbortSignal.any([stopping.signal, watch.signal]);
  const asked = (async (): Promise<ActivityRecord> => {
    for await (const { records } of rig.server.watch("activity.watch", {}, { signal })) {
      const record = records.find((held) => held.kind === "secret" && held.state === "blocked");

      if (record !== undefined) {
        await rig.server.call("activity.act", { id: record.id, ...act });

        return record;
      }
    }

    throw new Error("activity.watch ended without the request.");
  })();

  void asked.catch(() => undefined);

  try {
    const value = await run();
    const record = await asked;

    return { record, value };
  } finally {
    watch.abort();
    await asked.catch(() => undefined);
  }
}

async function callTool(
  tool: string,
  input: Record<string, unknown>,
): Promise<{ readonly chat: IdChat; readonly run: IdRun; readonly result: ChatsMessage }> {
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
          parts: [{ type: "tool_call", id: "c1", name: tool, input }],
        });

        const { entry } = await engine.call("tools.call", { run, call: "c1" });

        return { chat, run, result: entry.message };
      } finally {
        await engine.call("runs.finish", { run }).catch(() => undefined);
      }
    }
  } finally {
    claim.abort();
  }

  throw new Error("runs.claim ended without a run.");
}

test("the worker's extensions offer their tools to every run", async () => {
  await expect
    .poll(toolNames)
    .toEqual(
      expect.arrayContaining([
        "browser_open",
        "browser_capture",
        "canvas_render",
        "request_secret",
      ]),
    );
});

test("a browser tool runs in the browser of the owner's client", async () => {
  await expect.poll(toolNames).toContain("browser_open");

  const owner = dial(active().rig.socket, {
    browser: {
      async "browser.act"(params) {
        return { text: `opened ${String(params.args["url"])} for ${params.chat}`, page: "p1" };
      },
    },
  });

  try {
    await owner.call("server.version", {});

    const { chat, result } = await callTool("browser_open", { url: "https://example.com" });

    expect(result.outcome ?? "ok").toBe("ok");
    expect(result.parts[0]?.text).toBe(`opened https://example.com for ${chat}\n(page p1)`);
  } finally {
    owner.close();
  }
});

test("canvas_render rejects a non-integer height and draws with an integer height", async () => {
  await expect.poll(toolNames).toContain("canvas_render");

  const { rig, engine } = active();
  const { tools } = await engine.call("tools.list", {});
  const canvasTool = tools.find((tool) => tool.name === "canvas_render");

  expect(canvasTool?.input).toMatchObject({
    properties: {
      height: { type: "integer", minimum: 80, maximum: 2000 },
    },
  });

  const heights: (number | undefined)[] = [];
  const owner = dial(rig.socket, {
    canvas: {
      async "canvas.render"(params) {
        heights.push(params.height);

        return { canvas: "cv1" };
      },
    },
  });

  try {
    await owner.call("server.version", {});

    const rejected = await callTool("canvas_render", {
      title: "Chart",
      source: "export default function Chart() { return null; }",
      height: 120.5,
    });

    expect(rejected.result.outcome).toBe("error");
    expect(heights).toEqual([]);

    const drawn = await callTool("canvas_render", {
      title: "Chart",
      source: "export default function Chart() { return null; }",
      height: 300,
    });

    expect(drawn.result.outcome ?? "ok").toBe("ok");
    expect(drawn.result.parts[0]?.text).toBe("Drew canvas cv1.");
    expect(heights).toEqual([300]);
  } finally {
    owner.close();
  }
});

test("an agent's request for a secret is answered by the owner and kept where only a path shows", async () => {
  await expect.poll(toolNames).toContain("request_secret");

  const { record, value } = await whileAnsweringSecret({ text: "hunter2", days: 1 }, () =>
    callTool("request_secret", {
      name: "API_KEY",
      label: "API key",
      reason: "To call the API.",
      url: "https://example.com/keys",
    }),
  );
  const text = value.result.parts[0]?.text ?? "";
  const path = /It is in (.+)\.$/u.exec(text)?.[1];

  expect(record.title).toBe("API key");
  expect(record.url).toBe("https://example.com/keys");
  expect(record.msg).toBe("To call the API.");
  expect(record.actions).toEqual(expect.arrayContaining([{ id: "decline", label: "Decline" }]));
  expect(value.result.outcome ?? "ok").toBe("ok");
  expect(text).not.toContain("hunter2");
  expect(path).toBeDefined();
  expect(readFileSync(path ?? "", "utf8")).toBe("hunter2");
  const { secrets } = await active().rig.server.call("secrets.list", {});
  const key = secrets.find((secret) => secret.name === "API_KEY");
  expect(Date.parse(key?.expires_at ?? "") - Date.parse(key?.updated_at ?? "")).toBe(86_400_000);
});

test("declining a secret request ends the tool call in error without saving a secret", async () => {
  await expect.poll(toolNames).toContain("request_secret");

  const { record, value } = await whileAnsweringSecret({ action: "decline" }, () =>
    callTool("request_secret", {
      name: "DECLINED_KEY",
      label: "Declined key",
      reason: "To test declining.",
    }),
  );
  const { secrets } = await active().rig.server.call("secrets.list", {});

  expect(record.title).toBe("Declined key");
  expect(record.actions).toEqual(expect.arrayContaining([{ id: "decline", label: "Decline" }]));
  expect(value.result.outcome).toBe("error");
  expect(value.result.parts[0]?.text ?? "").toMatch(/owner.*declin/iu);
  expect(secrets.some((secret) => secret.name === "DECLINED_KEY")).toBe(false);
});

test("an MCP server the owner adds is started and its tools run on it", async () => {
  const { rig } = active();

  await rig.server.call("mcp.add", {
    name: "fake",
    command: process.execPath,
    args: [join(import.meta.dirname, "fixtures", "fake-mcp-server.mjs")],
  });

  await expect
    .poll(async () => (await rig.server.call("mcp.list", {})).servers[0], { timeout: 5000 })
    .toMatchObject({ state: "connected", tools: ["mcp_fake_echo_back"] });

  const { result } = await callTool("mcp_fake_echo_back", { text: "hi" });

  expect(result.parts[0]?.text).toBe("echo: hi");

  await rig.server.call("mcp.remove", { name: "fake" });
  await expect.poll(toolNames).not.toContain("mcp_fake_echo_back");
});
