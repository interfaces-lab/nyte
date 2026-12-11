import { randomUUIDv7 } from "node:crypto";
import { getEventListeners } from "node:events";
import { afterAll, beforeAll, expect, test } from "vitest";
import { connect, extensionHost, ServerError } from "../src/server/client.ts";
import type { Extension, ServiceHandlers } from "../src/server/client.ts";
import { dial, localSocket, runExtensions } from "../src/server/node.ts";
import { SERVER_START_MS, startServer } from "../src/server/testing.ts";
import type { TestServer } from "../src/server/testing.ts";

let rig: TestServer;

beforeAll(async () => {
  rig = await startServer();
}, SERVER_START_MS);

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

  await expect.poll(async () => (await rig.server.call("models.list", {})).connected).toBe(true);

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

test("runExtensions stops and rejects with conflict when another registration takes over its name", async () => {
  const firstReady = Promise.withResolvers<void>();
  const secondReady = Promise.withResolvers<void>();
  const firstStop = new AbortController();
  const secondStop = new AbortController();

  const running = runExtensions(
    rig.engineSocket,
    [makeExtension("takeover_test", () => firstReady.resolve())],
    firstStop.signal,
    () => undefined,
  );

  await firstReady.promise;

  const replacement = extensionHost([makeExtension("takeover_test", () => secondReady.resolve())]);
  const second = dial(rig.engineSocket, { extension: replacement.service });
  const holding = replacement.register(second, secondStop.signal);

  try {
    await secondReady.promise;
    await expect(running).rejects.toSatisfy(
      (error) => error instanceof ServerError && error.code === "conflict",
    );
  } finally {
    firstStop.abort();
    secondStop.abort();
    await holding.catch(() => undefined);
    second.close();
  }
});

test("runExtensions stops on permanent refusals and backs off on unavailable", async () => {
  const badStop = new AbortController();
  const badLogs: string[] = [];
  await expect(
    runExtensions(rig.engineSocket, [makeExtension("INVALID NAME")], badStop.signal, (line) =>
      badLogs.push(line),
    ),
  ).rejects.toSatisfy((error) => error instanceof ServerError && error.code === "bad_request");
  expect(badLogs).toEqual([]);

  const retryStop = new AbortController();
  const retriedTwice = Promise.withResolvers<void>();
  const retryLogs: string[] = [];
  const retrying = runExtensions(
    `${rig.engineSocket}.missing`,
    [makeExtension("retry_test")],
    retryStop.signal,
    (line) => {
      retryLogs.push(line);
      if (retryLogs.length >= 2) {
        retryStop.abort();
        retriedTwice.resolve();
      }
    },
  );
  await retriedTwice.promise;
  await retrying;
  expect(retryLogs[0]).toContain("100 ms");
  expect(retryLogs[1]).toContain("200 ms");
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

  const closedReady = Promise.withResolvers<void>();
  const closeHost = extensionHost([
    makeExtension("server_close_test", () => closedReady.resolve()),
  ]);
  const closeWorker = dial(rig.engineSocket, { extension: closeHost.service });
  const closeRun = closeHost.register(closeWorker, stopping.signal);
  await closedReady.promise;
  closeWorker.close();
  await closeRun;
  expect(getEventListeners(stopping.signal, "abort")).toHaveLength(0);

  await closeHost.register(closeWorker, stopping.signal);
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

  const badHost = extensionHost([makeExtension("INVALID NAME")]);
  const badWorker = dial(rig.engineSocket, { extension: badHost.service });
  await expect(badHost.register(badWorker, stopping.signal)).rejects.toSatisfy(
    (error) => error instanceof ServerError && error.code === "bad_request",
  );
  badWorker.close();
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

test("localSocket sends ?serve params only when given, and dial skips undefined service handlers", async () => {
  const dialSocket = localSocket(rig.engineSocket);
  const tryRegister = async (server: ReturnType<typeof connect>, name: string): Promise<void> => {
    for await (const event of server.watch("extensions.register", { name })) {
      expect(event).toBeDefined();
      break;
    }
  };

  for (const [label, server] of [
    ["plain_test", connect(dialSocket())],
    ["empty_serve_test", connect(dialSocket([]))],
    ["skipped_test", dial(rig.engineSocket, { extension: undefined })],
  ] as const) {
    try {
      await expect(tryRegister(server, label)).rejects.toSatisfy(
        (error) => error instanceof ServerError && error.code === "bad_request",
      );
    } finally {
      server.close();
    }
  }

  const host = extensionHost([makeExtension("local_serve_test")]);
  const serving = connect(dialSocket(["extension", "models"]), { extension: host.service });
  try {
    await expect.poll(async () => (await rig.server.call("models.list", {})).connected).toBe(true);
    const stop = new AbortController();
    for await (const event of serving.watch(
      "extensions.register",
      { name: "local_serve_test" },
      { signal: stop.signal },
    )) {
      expect(event.settings).toEqual({});
      stop.abort();
    }
  } finally {
    serving.close();
  }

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
    await expect.poll(async () => (await rig.server.call("models.list", {})).connected).toBe(false);
  } finally {
    stopMixed.abort();
    await running;
    mixed.close();
  }
});
