import { expect, test } from "vitest";
import { RpcError, spawnRpcProcess, UndeliveredError } from "../../src/agents/rpc-process.ts";
import type { RpcOptions, RpcProcess } from "../../src/agents/rpc-process.ts";

const IGNORE: RpcOptions = {
  includeJsonRpcVersion: true,
  onNotification: () => undefined,
  onRequest: async (method) => {
    throw new RpcError(method, -32_601, "no such method");
  },
};

function agent(script: string, name?: string, options = IGNORE): Promise<RpcProcess> {
  return spawnRpcProcess(
    { name, command: process.execPath, args: ["-e", script], cwd: process.cwd(), env: process.env },
    options,
  );
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

test("messages are split on line feeds only, and a line that isn't JSON is dropped", async () => {
  const notes: unknown[] = [];
  const started = await agent(
    String.raw`process.stdout.write('{"method":"n","params":"a\u2028b"}\r\nnot json\n\n{"method":"n","params":' + '2}\n')`,
    undefined,
    { ...IGNORE, onNotification: (_, params) => notes.push(params) },
  );

  await started.closed;
  expect(notes).toEqual(["a\u2028b", 2]);
  expect(await started.exited).toMatchObject({ code: 0 });
});

test("start failure rejects, and a write to a dead process says how it ended", async () => {
  await expect(
    spawnRpcProcess(
      { command: "/nonexistent/agent", args: [], cwd: process.cwd(), env: process.env },
      IGNORE,
    ),
  ).rejects.toThrow();

  const started = await agent(
    `process.stdin.destroy(); console.error("this build is broken"); process.exit(3)`,
    "Broken",
  );

  await started.exited;
  await expect(started.notify("hello", 1)).rejects.toThrow(
    "Broken exited with code 3 before it was done. It said: this build is broken",
  );

  const dying = await agent(`console.error("no licence"); process.exit(4)`, "Dying");
  const written = await Promise.allSettled(
    Array.from({ length: 50 }, () => dying.notify("filler", "x".repeat(65_536))),
  );
  const failures = written.flatMap((each) =>
    each.status === "rejected" ? [String(each.reason)] : [],
  );

  expect(new Set(failures)).toEqual(
    new Set(["Error: Dying exited with code 4 before it was done. It said: no licence"]),
  );

  expect((await dying.exited).code).toBe(4);
});

test("kill ends the process and what it started", async () => {
  const child = Promise.withResolvers<number>();
  const started = await agent(
    `const { spawn } = require("node:child_process");
     const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
     console.log(JSON.stringify({ method: "child", params: child.pid }));
     setInterval(() => {}, 1000);`,
    undefined,
    { ...IGNORE, onNotification: (_, params) => child.resolve(Number(params)) },
  );
  const grandchild = await child.promise;

  expect(alive(grandchild)).toBe(true);
  await started.kill();
  expect(started.hasExited).toBe(true);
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
  const notes: [string, unknown][] = [];
  const answered = Promise.withResolvers<unknown>();
  const rpc = await agent(PEER, "Peer", {
    includeJsonRpcVersion: true,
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

test("a process counts as gone once it exits, though what it started holds its output open", async () => {
  const child = Promise.withResolvers<number>();
  const started = await agent(
    `const { spawn } = require("node:child_process");
     const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
     process.stdout.write(JSON.stringify({ method: "child", params: child.pid }) + "\\n");
     process.stdin.once("data", () => process.exit(0));`,
    "Leaver",
    { ...IGNORE, onNotification: (_, params) => child.resolve(Number(params)) },
  );
  const grandchild = await child.promise;

  await expect(started.request("work", {})).rejects.toThrow(
    "Leaver exited with code 0 before it was done.",
  );
  expect(started.hasExited).toBe(true);
  await expect(started.request("more", {})).rejects.toThrow(UndeliveredError);
  expect(alive(grandchild)).toBe(true);
  await started.kill();
  await expect.poll(() => alive(grandchild)).toBe(false);
});

test("a process that closed its output counts as gone, and a message it was sent before may have reached it", async () => {
  const started = await agent(
    `process.stdin.once("data", () => process.stdout.end(() => setTimeout(() => process.exit(0), 60)));`,
    "Leaver",
  );
  const lost = await started.request("work", {}).catch((error: unknown) => error);

  expect(lost).toBeInstanceOf(Error);
  expect(lost).not.toBeInstanceOf(UndeliveredError);
  expect(started.hasExited).toBe(true);
});

test("a request to a process that reads nothing ends with its signal and its time limit", async () => {
  const deaf = await agent("process.stdin.pause(); setInterval(() => {}, 1000);", "Deaf");
  const long = "x".repeat(4 * 1024 * 1024);
  const stopping = new AbortController();
  const waiting = deaf.request("work", long, { signal: stopping.signal });

  stopping.abort(new Error("stopped"));
  await expect(waiting).rejects.toThrow("stopped");
  await expect(deaf.request("work", long, { timeoutMs: 20 })).rejects.toThrow(
    "Deaf didn't answer work in 0.02 s.",
  );
  await deaf.kill();
});

const STUBBORN = `const { spawn } = require("node:child_process");
  const child = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); console.log(1); setInterval(() => {}, 1000)"], { stdio: ["ignore", "pipe", "ignore"] });
  child.stdout.once("data", () => process.stdout.write(JSON.stringify({ method: "child", params: child.pid }) + "\\n"));`;

test.for([
  ["that ends when it is told", "process.stdin.resume();"],
  ["that has left by itself", 'process.stdin.once("data", () => process.exit(0));'],
] as const)(
  "kill of a process %s also ends a child that ignores SIGTERM",
  { timeout: 10_000 },
  async ([, then]) => {
    const child = Promise.withResolvers<number>();
    const started = await agent(`${STUBBORN} ${then}`, "Parent", {
      ...IGNORE,
      onNotification: (_, params) => child.resolve(Number(params)),
    });
    const stubborn = await child.promise;

    if (then.includes("exit")) {
      await started.notify("leave", {});
      await started.exited;
      expect(alive(stubborn)).toBe(true);
    }
    await started.kill();
    expect(alive(stubborn)).toBe(false);
  },
);
