import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { open } from "../src/connect/index.ts";
import type { Connection } from "../src/connect/index.ts";
import { ServerError } from "../src/server/client.ts";
import type { ChatsChange, IdChat, ServerSocket } from "../src/server/client.ts";
import { dial, fileOutbox, localSocket } from "../src/server/node.ts";
import { makeRepo, SERVER_START_MS, startServer } from "../src/server/testing.ts";
import type { TestServer } from "../src/server/testing.ts";

let rig: TestServer;
let scratch: string;

beforeAll(async () => {
  rig = await startServer();
  scratch = mkdtempSync(join(tmpdir(), "nyte-connect-"));
}, SERVER_START_MS);

afterAll(async () => {
  await rig.stop();
  rmSync(scratch, { recursive: true, force: true });
});

const POLL = { timeout: 3000, interval: 10 } as const;

function newChat(): IdChat {
  return `chat_${crypto.randomUUID()}`;
}

async function opened(connection: Connection): Promise<void> {
  await expect.poll(() => connection.state.get().kind, POLL).toBe("open");
}

function shows(event: ChatsChange, id: string): boolean {
  return event.turns.some((turn) => turn.id === id) || event.waiting_ids?.includes(id) === true;
}

interface Recorder {
  readonly events: ChatsChange[];
  next(wanted: (event: ChatsChange) => boolean): Promise<ChatsChange>;
  stop(): void;
}

function record(connection: Connection, chat: IdChat): Recorder {
  const events: ChatsChange[] = [];
  const waiters = new Set<{
    wanted: (event: ChatsChange) => boolean;
    found: (event: ChatsChange) => void;
  }>();
  const stop = new AbortController();

  void (async () => {
    for await (const event of connection.watch("turns.watch", { chat }, { signal: stop.signal })) {
      events.push(event);

      for (const waiter of waiters) {
        if (!waiter.wanted(event)) continue;
        waiters.delete(waiter);
        waiter.found(event);
      }
    }
  })().catch(() => undefined);

  return {
    events,
    next: (wanted) => new Promise((found) => waiters.add({ wanted, found })),
    stop: () => stop.abort(),
  };
}

test("a message starting a chat is sent, then stays listed as sent until discarded", async () => {
  const connection = open(localSocket(rig.socket));
  const chat = newChat();
  const id = connection.outbox.send({ chat, text: "hello", create: { title: "greeting" } });

  expect(connection.outbox.get()).toMatchObject([{ id, state: "sending" }]);
  await expect.poll(() => connection.outbox.get()[0]?.state, POLL).toBe("sent");

  const chatView = record(connection, chat);
  const shown = await chatView.next((event) => shows(event, id));

  expect(shown.chat?.title).toBe("greeting");
  expect(shown.turns?.find((turn) => turn.id === id)?.text).toBe("hello");
  connection.outbox.discard(id);
  expect(connection.outbox.get()).toEqual([]);
  chatView.stop();
  connection.close();
});

test("a connection says whether the server serves the API these types were generated from", async () => {
  const current = open(localSocket(rig.socket));
  const other = open(holdingServer().dial);

  await opened(current);
  await opened(other);
  expect(current.state.get()).toMatchObject({ sameSchema: true });
  expect(other.state.get()).toMatchObject({ sameSchema: false });
  current.close();
  other.close();
});

test("a refused message stays in the outbox until discarded", async () => {
  const connection = open(localSocket(rig.socket));
  const id = connection.outbox.send({ chat: newChat(), text: "to a chat that doesn't exist" });

  await expect.poll(() => connection.outbox.get()[0]?.state, POLL).toBe("refused");
  const [refused] = connection.outbox.get();

  expect(refused?.state === "refused" && refused.error.code).toBe("not_found");
  connection.outbox.discard(id);
  expect(connection.outbox.get()).toEqual([]);
  connection.close();
});

test(
  "across a server restart a watch starts again from a snapshot and a message written meanwhile is sent",
  async () => {
    const connection = open(localSocket(rig.socket));
    const chat = newChat();

    await connection.call("chats.create", { id: chat, title: "survives" });
    const chatView = record(connection, chat);

    const fullView = (event: ChatsChange): boolean => event.chat.title === "survives";

    await chatView.next(fullView);
    const restarting = rig.restart();

    await expect.poll(() => connection.state.get().kind, POLL).toBe("away");
    const id = connection.outbox.send({ chat, text: "written while the server was down" });
    const again = chatView.next(fullView);

    await restarting;
    connection.wake();
    await again;
    await expect.poll(() => chatView.events.some((event) => shows(event, id)), POLL).toBe(true);
    expect(connection.outbox.get()).toMatchObject([{ id, state: "sent" }]);
    chatView.stop();
    connection.close();
  },
  SERVER_START_MS,
);

test("a message kept in a file outbox is sent by the next connection that opens it", async () => {
  const path = join(scratch, "outbox.json");
  const chat = newChat();
  const offline = open(
    () => {
      throw new Error("no network");
    },
    { outbox: fileOutbox(path) },
  );

  const id = offline.outbox.send({ chat, text: "kept on disk", create: {} });

  offline.close();

  const online = open(localSocket(rig.socket), { outbox: fileOutbox(path) });

  expect(online.outbox.get()).toMatchObject([{ id, state: "sending" }]);
  await expect.poll(() => online.outbox.get()[0]?.state, POLL).toBe("sent");
  expect(fileOutbox(path).load()).toEqual([]);
  const chatView = record(online, chat);

  await chatView.next((event) => shows(event, id));
  chatView.stop();
  online.close();
});

test("a connection to another server than the one paired with is refused", async () => {
  const connection = open(localSocket(rig.socket), { server: "server_someone-else" });

  await expect(connection.call("server.version", {})).rejects.toSatisfy(
    (cause) => cause instanceof ServerError && cause.code === "unavailable",
  );
  await expect.poll(() => connection.state.get().kind, POLL).toBe("refused");
  connection.close();
});

test(
  "a connection opened with serving answers service callbacks and keeps serving after a server restart",
  async () => {
    const served: (readonly string[] | undefined)[] = [];
    const drawn: string[] = [];
    const baseDial = localSocket(rig.socket);
    const plain = open(
      (names) => {
        served.push(names);
        return baseDial(names);
      },
      { serving: { browser: undefined } },
    );

    await opened(plain);
    expect(served).toEqual([undefined]);
    plain.close();
    served.length = 0;

    const connection = open(
      (names) => {
        served.push(names);
        return baseDial(names);
      },
      {
        serving: {
          browser: {
            "browser.act": async ({ action, args }) => ({
              text: `${action} ${typeof args["url"] === "string" ? args["url"] : ""}`,
              page: "p1",
            }),
          },
          canvas: {
            "canvas.render": async ({ title }) => {
              drawn.push(title);
              return { height: 120 };
            },
            "canvas.preview": () => Promise.reject(new Error("This test draws no previews.")),
          },
        },
      },
    );

    await opened(connection);
    expect(served).toEqual([["browser", "canvas"]]);

    const chat = newChat();
    await connection.call("chats.create", { id: chat });
    const run = `run_${crypto.randomUUID()}`;
    const engine1 = dial(rig.engineSocket);
    try {
      await expect(
        engine1.call("browser.act", {
          chat,
          run,
          action: "open",
          args: { url: "https://nyte.ai" },
        }),
      ).resolves.toEqual({ text: "open https://nyte.ai", page: "p1" });
      await expect(
        engine1.call("canvas.render", {
          chat,
          run,
          call: "c1",
          title: "chart",
          source: "export default () => null;",
        }),
      ).resolves.toMatchObject({ canvas: expect.any(String) });
      expect(drawn).toEqual(["chart"]);
    } finally {
      engine1.close();
    }

    const restarting = rig.restart();
    await expect.poll(() => connection.state.get().kind, POLL).toBe("away");
    await restarting;
    connection.wake();
    await opened(connection);

    expect(served.length).toBeGreaterThanOrEqual(2);
    expect(served.at(-1)).toEqual(["browser", "canvas"]);

    const engine2 = dial(rig.engineSocket);
    try {
      await expect(
        engine2.call("browser.act", {
          chat,
          run,
          action: "open",
          args: { url: "https://nyte.ai/after" },
        }),
      ).resolves.toEqual({ text: "open https://nyte.ai/after", page: "p1" });
      await expect(
        engine2.call("canvas.render", {
          chat,
          run,
          call: "c2",
          title: "table",
          source: "export default () => null;",
        }),
      ).resolves.toMatchObject({ canvas: expect.any(String) });
      expect(drawn).toEqual(["chart", "table"]);
    } finally {
      engine2.close();
    }

    connection.close();
  },
  SERVER_START_MS,
);

async function drain<T, R>(stream: AsyncIterable<T, R>): Promise<{ events: T[]; result: R }> {
  const events: T[] = [];
  const iterator = stream[Symbol.asyncIterator]();
  for (;;) {
    const next = await iterator.next();
    if (next.done) return { events, result: next.value };
    events.push(next.value);
  }
}

test("files.search returns its final truncated result through both Server.watch and Connection.watch", async () => {
  const repo = makeRepo();
  repo.write("a.txt", "needle one\n");
  repo.write("b.txt", "needle two\n");
  const connection = open(localSocket(rig.socket));

  try {
    await opened(connection);

    const limitedServer = await drain(
      rig.server.watch("files.search", { folder: repo.dir, query: "needle", limit: 1 }),
    );
    expect(limitedServer.events).toHaveLength(1);
    expect(limitedServer.result).toEqual({ truncated: true });

    const limitedConnection = await drain(
      connection.watch("files.search", { folder: repo.dir, query: "needle", limit: 1 }),
    );
    expect(limitedConnection.events).toHaveLength(1);
    expect(limitedConnection.result).toEqual({ truncated: true });

    const fullServer = await drain(
      rig.server.watch("files.search", { folder: repo.dir, query: "needle", limit: 10 }),
    );
    expect(fullServer.events).toHaveLength(2);
    expect(fullServer.result).toEqual({});
    expect(Boolean(fullServer.result?.truncated)).toBe(false);

    const fullConnection = await drain(
      connection.watch("files.search", { folder: repo.dir, query: "needle", limit: 10 }),
    );
    expect(fullConnection.events).toHaveLength(2);
    expect(fullConnection.result).toEqual({});
    expect(Boolean(fullConnection.result?.truncated)).toBe(false);
  } finally {
    connection.close();
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("a stream the server refuses ends with its error instead of opening again", async () => {
  const connection = open(localSocket(rig.socket));

  await opened(connection);
  const events = connection.watch("turns.watch", { chat: newChat() })[Symbol.asyncIterator]();

  await expect(events.next()).rejects.toSatisfy(
    (cause) => cause instanceof ServerError && cause.code === "not_found",
  );
  connection.close();
});

type Listener = (event: { readonly data: unknown }) => void;

interface Listeners {
  readonly open: Listener[];
  readonly close: Listener[];
  readonly message: Listener[];
}

interface FakeServer {
  readonly dial: () => ServerSocket;
  readonly asked: string[];
  readonly bothAsked: Promise<void>;
  drop(): void;
  die(): void;
}

function holdingServer(): FakeServer {
  const asked: string[] = [];
  const bothAsked = Promise.withResolvers<void>();
  let sockets = 0;
  let dropCurrent = (): void => undefined;
  let killCurrent = (): void => undefined;

  return {
    asked,
    bothAsked: bothAsked.promise,
    drop: () => dropCurrent(),
    die: () => killCurrent(),
    dial() {
      const answersHeldCalls = sockets > 0;
      sockets += 1;
      const listeners: Listeners = { open: [], close: [], message: [] };
      let readyState = 0;
      let dead = false;
      const reply = (id: unknown, result: object): void => {
        for (const listener of listeners.message) {
          listener({ data: JSON.stringify({ type: "response", id, result }) });
        }
      };
      const socket: ServerSocket = {
        get readyState() {
          return readyState;
        },
        send(data) {
          if (dead) return;
          const frame: unknown = JSON.parse(String(data));

          if (typeof frame !== "object" || frame === null) return;
          if (!("method" in frame) || !("id" in frame)) return;
          const method = String(frame.method);

          if (method === "server.version") {
            reply(frame.id, { version: "fake", build: "fake", id: "server_fake", name: "fake" });

            return;
          }

          asked.push(method);

          if (asked.length === 2) bothAsked.resolve();

          if (answersHeldCalls) queueMicrotask(() => reply(frame.id, {}));
        },
        close() {
          if (readyState === 3 || dead) return;
          readyState = 3;

          for (const listener of listeners.close) listener({ data: null });
        },
        addEventListener(type: keyof Listeners, listener: Listener) {
          listeners[type].push(listener);
        },
      };

      dropCurrent = () => socket.close();
      killCurrent = () => {
        dead = true;
      };
      queueMicrotask(() => {
        readyState = 1;

        for (const listener of listeners.open) listener({ data: null });
      });

      return socket;
    },
  };
}

test("a call the connection drops under is sent again only when the schema says it may be", async () => {
  const fake = holdingServer();
  const connection = open(fake.dial);
  const chat = newChat();

  await opened(connection);
  const move = connection.call("chats.move", { chat, entry: `entry_${crypto.randomUUID()}` });
  const send = connection.call("chats.send", {
    chat,
    id: `entry_${crypto.randomUUID()}`,
    text: "again",
  });

  await fake.bothAsked;
  fake.drop();

  await expect(move).rejects.toSatisfy(
    (cause) => cause instanceof ServerError && cause.code === "unknown",
  );
  await expect(send).resolves.toEqual({});
  expect(fake.asked).toEqual(["chats.move", "chats.send", "chats.send"]);
  connection.close();
});

test("a stream the connection drops under opens again only when the schema says it may", async () => {
  const fake = holdingServer();
  const connection = open(fake.dial);

  await opened(connection);
  const glances = connection.watch("models.watch", {})[Symbol.asyncIterator]();
  const claims = connection.watch("runs.claim", { wait: true })[Symbol.asyncIterator]();
  const nextGlance = glances.next();
  const nextClaim = claims.next();

  await fake.bothAsked;
  fake.drop();

  await expect(nextClaim).rejects.toSatisfy(
    (cause) => cause instanceof ServerError && cause.code === "unknown",
  );
  await expect(nextGlance).resolves.toMatchObject({ done: true });
  expect(fake.asked.toSorted()).toEqual(["models.watch", "models.watch", "runs.claim"]);
  connection.close();
});

afterEach(() => {
  vi.useRealTimers();
});

const PROBE_MS = 3000;

test("a stream opens again when wake finds a server that stopped answering and never said it closed", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const fake = holdingServer();
  const connection = open(fake.dial);

  await opened(connection);
  const glances = connection.watch("models.watch", {})[Symbol.asyncIterator]();
  const nextGlance = glances.next();

  await vi.waitUntil(() => fake.asked.length === 1);
  fake.die();
  connection.wake();
  await vi.advanceTimersByTimeAsync(PROBE_MS);

  await expect(nextGlance).resolves.toMatchObject({ done: true });
  expect(fake.asked).toEqual(["models.watch", "models.watch"]);
  connection.close();
});

test("closing leaves no timer behind to keep the process running", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const away = open(() => {
    throw new Error("no network");
  });
  const fake = holdingServer();
  const probing = open(fake.dial);

  await expect.poll(() => away.state.get().kind, POLL).toBe("away");
  await opened(probing);
  fake.die();
  probing.wake();
  away.close();
  probing.close();
  await vi.advanceTimersByTimeAsync(0);

  expect(vi.getTimerCount()).toBe(0);
});
