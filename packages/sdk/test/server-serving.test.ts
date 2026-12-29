import { randomUUIDv7 } from "node:crypto";
import { getEventListeners } from "node:events";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { connect, extensionHost, first } from "../src/server/client.ts";
import type { Extension, ServiceHandlers } from "../src/server/client.ts";
import { dial, localSocket } from "../src/server/node.ts";
import { SERVER_START_MS, startServer } from "../src/server/testing.ts";
import type { TestServer } from "../src/server/testing.ts";

let rig: TestServer;

beforeAll(async () => {
  rig = await startServer();
}, SERVER_START_MS);

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await rig?.stop();
});

function makeExtension(name: string, onRegistered?: () => void): Extension {
  return {
    manifest: { name },
    settings: () => onRegistered?.(),
  };
}

test("the owner canceling a sign-in aborts the engine's callback, and the owner sees it fail", async () => {
  const aborted = Promise.withResolvers<void>();
  const unused = async (): Promise<Record<string, never>> => ({});

  const models: ServiceHandlers<"models"> = {
    "models.refresh": unused,
    "models.refresh_limits": unused,
    "models.offered": async () => ({ models: [] }),
    "models.probe": async () => ({ models: [] }),
    "models.add_provider": async () => ({ provider: "", file: "" }),
    "models.update_agent": unused,
    "accounts.select": unused,
    "accounts.rename": unused,
    "accounts.remove": unused,
    "accounts.answer": unused,
    async "accounts.login"(_request, { signal, emit }) {
      emit({ type: "open", url: "https://acme.test/device", code: "WXYZ-1234" });
      emit({ type: "waiting" });

      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });

      aborted.resolve();

      throw signal.reason;
    },
  };

  const engine = dial(rig.engineSocket, { models });

  await expect.poll(async () => (await first(rig.server, "models.watch", {})).connected).toBe(true);

  const steps: string[] = [];
  const login = { id: "login-1", provider: "acme", method: "oauth" };

  for await (const step of rig.server.watch("accounts.login", login)) {
    steps.push(step.code === undefined ? step.type : `${step.type} ${step.code}`);

    if (step.type === "waiting") await rig.server.call("accounts.cancel", { id: "login-1" });
  }

  await aborted.promise;
  expect(steps).toEqual(["open WXYZ-1234", "waiting", "failed"]);
  engine.close();
});

test("extensionHost.register ends promptly on connection close with 0 or more extensions and leaks no abort listeners", async () => {
  const stopping = new AbortController();

  const emptyHost = extensionHost();
  const emptyWorker = dial(rig.engineSocket, { extension: emptyHost.service });
  await emptyWorker.call("server.version", {});
  const emptyRun = emptyHost.register(emptyWorker, stopping.signal);
  emptyWorker.close();
  await emptyRun;
  expect(getEventListeners(stopping.signal, "abort")).toHaveLength(0);

  const registered = Promise.withResolvers<void>();
  const host = extensionHost([makeExtension("close_test", () => registered.resolve())]);
  const rawSocket = localSocket(rig.engineSocket)(["extension"]);
  const worker = connect(rawSocket, { extension: host.service });
  const activeRun = host.register(worker, stopping.signal);

  await registered.promise;
  rawSocket.close();
  await activeRun;
  expect(getEventListeners(stopping.signal, "abort")).toHaveLength(0);

  await host.register(worker, stopping.signal);
  expect(getEventListeners(stopping.signal, "abort")).toHaveLength(0);

  const abortReady = Promise.withResolvers<void>();
  const abortHost = extensionHost([makeExtension("abort_test", () => abortReady.resolve())]);
  const abortWorker = dial(rig.engineSocket, { extension: abortHost.service });
  const abortCtrl = new AbortController();
  const abortRun = abortHost.register(abortWorker, abortCtrl.signal);
  await abortReady.promise;
  abortCtrl.abort();
  await abortRun;
  abortWorker.close();
  expect(getEventListeners(abortCtrl.signal, "abort")).toHaveLength(0);

  const refused = Promise.withResolvers<unknown>();
  vi.spyOn(console, "error").mockImplementation((message: unknown) => refused.resolve(message));
  const goodReady = Promise.withResolvers<void>();
  const mixedHost = extensionHost([
    makeExtension("INVALID NAME"),
    makeExtension("good_test", () => goodReady.resolve()),
  ]);
  const mixedWorker = dial(rig.engineSocket, { extension: mixedHost.service });
  const mixedRun = mixedHost.register(mixedWorker, stopping.signal);
  await goodReady.promise;
  expect(await refused.promise).toMatch(/^The server refused the extension INVALID NAME: /u);
  mixedWorker.close();
  await mixedRun;
  expect(getEventListeners(stopping.signal, "abort")).toHaveLength(0);

  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  const idleWorker = dial(rig.engineSocket);
  await emptyHost.register(idleWorker, alreadyAborted.signal);
  idleWorker.close();
  expect(getEventListeners(alreadyAborted.signal, "abort")).toHaveLength(0);
});

test("extensionHost supports dynamic add, replace by name, and remove without leaking abort listeners", async () => {
  const host = extensionHost();
  const worker = dial(rig.engineSocket, { extension: host.service });
  const stop = new AbortController();
  const running = host.register(worker, stop.signal);

  try {
    const v1Ready = Promise.withResolvers<void>();
    const removeV1 = host.add({
      manifest: { name: "dynamic_test", commands: [{ name: "dyn", description: "Dynamic" }] },
      settings: () => v1Ready.resolve(),
      async command() {
        return { notice: "v1" };
      },
    });
    await v1Ready.promise;
    expect(
      (await rig.server.call("commands.run", { name: "dyn", id: `entry_${randomUUIDv7()}` }))
        .notice,
    ).toBe("v1");

    const v2Ready = Promise.withResolvers<void>();
    const removeV2 = host.add({
      manifest: { name: "dynamic_test", commands: [{ name: "dyn", description: "Dynamic v2" }] },
      settings: () => v2Ready.resolve(),
      async command() {
        return { notice: "v2" };
      },
    });
    await v2Ready.promise;
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(1);

    removeV1();
    expect(
      (await rig.server.call("commands.run", { name: "dyn", id: `entry_${randomUUIDv7()}` }))
        .notice,
    ).toBe("v2");

    removeV2();
    await expect
      .poll(async () =>
        (await rig.server.call("commands.list", {})).commands.some((c) => c.name === "dyn"),
      )
      .toBe(false);
  } finally {
    stop.abort();
    await running;
    worker.close();
  }
  expect(getEventListeners(stop.signal, "abort")).toHaveLength(0);
});

test("dial skips undefined service handlers", async () => {
  const ready = Promise.withResolvers<void>();
  const toolHost = extensionHost([
    {
      manifest: { name: "mixed_serve_test", commands: [{ name: "ping", description: "Ping" }] },
      settings: () => ready.resolve(),
      async command() {
        return { notice: "pong" };
      },
    },
  ]);
  const mixed = dial(rig.engineSocket, { extension: toolHost.service, models: undefined });
  const stopMixed = new AbortController();
  const running = toolHost.register(mixed, stopMixed.signal);
  try {
    await ready.promise;
    const answer = await rig.server.call("commands.run", {
      name: "ping",
      id: `entry_${randomUUIDv7()}`,
    });
    expect(answer.notice).toBe("pong");
    await expect
      .poll(async () => (await first(rig.server, "models.watch", {})).connected)
      .toBe(false);
  } finally {
    stopMixed.abort();
    await running;
    mixed.close();
  }
});
