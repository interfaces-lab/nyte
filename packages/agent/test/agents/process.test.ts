import { expect, test } from "vitest";
import { startAgent } from "../../src/agents/process.ts";
import type { AgentProcess } from "../../src/agents/process.ts";
import { connectRpc, RpcError } from "../../src/agents/rpc.ts";

function agent(script: string, name?: string): Promise<AgentProcess> {
  return startAgent({
    name,
    command: process.execPath,
    args: ["-e", script],
    cwd: process.cwd(),
    env: process.env,
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

test("records are split on line feeds only, and a line that isn't JSON is dropped", async () => {
  const started = await agent(
    String.raw`process.stdout.write('{"text":"a\u2028b"}\r\nnot json\n\n{"n":' + '2}\n')`,
  );
  const records: unknown[] = [];

  for await (const record of started.records) records.push(record);

  expect(records).toEqual([{ text: "a\u2028b" }, { n: 2 }]);
  expect(await started.exited).toMatchObject({ code: 0 });
});

test("a command that can't be started rejects", async () => {
  await expect(
    startAgent({ command: "/nonexistent/agent", args: [], cwd: process.cwd(), env: process.env }),
  ).rejects.toThrow();
});

test("a write to a process that has died says how it ended and what it last said", async () => {
  const started = await agent(
    `process.stdin.destroy(); console.error("this build is broken"); process.exit(3)`,
    "Broken",
  );

  await started.exited;
  await expect(started.write({ hello: 1 })).rejects.toThrow(
    "Broken exited with code 3 before it was done. It said: this build is broken",
  );

  const dying = await agent(`console.error("no licence"); process.exit(4)`, "Dying");
  const written = await Promise.allSettled(
    Array.from({ length: 50 }, () => dying.write({ filler: "x".repeat(4096) })),
  );
  const refused = written.filter((each) => each.status === "rejected");

  for (const each of refused) {
    expect(String(each.reason)).toContain(
      "Dying exited with code 4 before it was done. It said: no licence",
    );
  }

  expect((await dying.exited).code).toBe(4);
});

test("kill ends the process and what it started", async () => {
  const started = await agent(
    `const { spawn } = require("node:child_process");
     const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
     console.log(JSON.stringify({ child: child.pid }));
     setInterval(() => {}, 1000);`,
  );
  let grandchild = 0;

  for await (const record of started.records) {
    if (typeof record === "object" && record !== null && "child" in record) {
      grandchild = Number(record.child);

      break;
    }
  }

  expect(alive(grandchild)).toBe(true);
  await started.kill();
  expect(started.gone).toBe(true);
  await expect.poll(() => alive(grandchild)).toBe(false);
});

const PEER = `
  const lines = require("node:readline").createInterface({ input: process.stdin });
  const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
  lines.on("line", (line) => {
    const message = JSON.parse(line);
    if (message.method === "echo") send({ jsonrpc: "2.0", id: message.id, result: message.params });
    if (message.method === "refuse") send({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: "Authentication required", data: { why: "signed out" } } });
    if (message.method === "ask") send({ jsonrpc: "2.0", id: "from-agent", method: "permission", params: { tool: "shell" } });
    if (message.method === "note") send({ jsonrpc: "2.0", method: "noted", params: message.params });
    if (message.method === "die") { console.error("out of memory"); process.exit(9); }
    if (message.id === "from-agent") send({ jsonrpc: "2.0", method: "answered", params: message.result ?? message.error });
  });
`;

test("requests, notifications and an agent's own requests cross in both directions", async () => {
  const started = await agent(PEER, "Peer");
  const notes: [string, unknown][] = [];
  const answered = Promise.withResolvers<unknown>();
  const rpc = connectRpc(started, {
    name: "Peer",
    versioned: true,
    onNotification(method, params) {
      notes.push([method, params]);
      if (method === "answered") answered.resolve(params);
    },
    async onRequest(method, params) {
      if (method !== "permission") throw new RpcError(method, -32_601, "no such method");

      return { allowed: params };
    },
  });

  expect(await rpc.request("echo", { hello: "there" })).toEqual({ hello: "there" });
  await rpc.notify("note", { seen: true });

  const refused = await rpc.request("refuse", {}).catch((error: unknown) => error);

  expect(refused).toBeInstanceOf(RpcError);
  expect(refused).toMatchObject({ code: -32_000, data: { why: "signed out" } });

  await rpc.notify("ask", {});
  expect(await answered.promise).toEqual({ allowed: { tool: "shell" } });
  expect(notes[0]).toEqual(["noted", { seen: true }]);

  await expect(rpc.request("silent", {}, { timeoutMs: 20 })).rejects.toThrow(
    "Peer didn't answer silent in 0.02 s.",
  );

  const stopping = new AbortController();
  const waiting = rpc.request("silent", {}, { signal: stopping.signal });

  stopping.abort(new Error("stopped"));
  await expect(waiting).rejects.toThrow("stopped");

  const lost = rpc.request("silent", {});

  await rpc.notify("die", {});
  await expect(lost).rejects.toThrow(
    "Peer exited with code 9 before it was done. It said: out of memory",
  );
  await rpc.closed;
});
