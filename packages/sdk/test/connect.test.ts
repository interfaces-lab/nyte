import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { open, watchChat, watchChats } from "../src/connect/index.ts";
import type { ChatState, Connection, Live } from "../src/connect/index.ts";
import { ServerError } from "../src/server/client.ts";
import type { IdChat, ServerSocket } from "../src/server/client.ts";
import { fileOutbox, localSocket } from "../src/server/node.ts";
import { SERVER_START_MS, startServer } from "../src/server/testing.ts";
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

function until<T>(live: Live<T>, done: (value: T) => boolean): Promise<T> {
  return new Promise((resolve) => {
    const check = (): boolean => {
      const value = live.get();

      if (!done(value)) return false;
      resolve(value);

      return true;
    };

    if (check()) return;
    const leave = live.subscribe(() => {
      if (check()) leave();
    });
  });
}

function newChat(): IdChat {
  return `chat_${crypto.randomUUID()}`;
}

function shows(state: ChatState, id: string): boolean {
  return (
    state.view?.turns.some((turn) => turn.id === id) === true ||
    state.view?.waitingIds.includes(id) === true
  );
}

function opened(connection: Connection): Promise<unknown> {
  return until(connection.state, (state) => state.kind === "open");
}

test("a message starting a chat leaves the outbox once the chat shows it", async () => {
  const connection = open(localSocket(rig.socket));
  const chat = newChat();
  const watched = watchChat(connection, chat);
  const leave = watched.subscribe(() => undefined);
  const id = connection.outbox.send({ chat, text: "hello", create: { title: "greeting" } });

  expect(connection.outbox.get().map((one) => one.id)).toEqual([id]);

  const settled = await until(watched, (state) => shows(state, id) && state.unsent.length === 0);

  expect(settled.view?.info.title).toBe("greeting");
  expect(settled.view?.turns.find((turn) => turn.id === id)?.text).toBe("hello");
  expect(connection.outbox.get()).toEqual([]);
  leave();
  connection.close();
});

test("a refused message stays in the outbox until discarded", async () => {
  const connection = open(localSocket(rig.socket));
  const id = connection.outbox.send({ chat: newChat(), text: "to a chat that doesn't exist" });

  const [refused] = await until(connection.outbox, (list) => list[0]?.state === "refused");

  expect(refused?.state === "refused" && refused.error.code).toBe("not_found");
  connection.outbox.discard(id);
  expect(connection.outbox.get()).toEqual([]);
  connection.close();
});

test(
  "across a server restart the views open whole again and a message written meanwhile arrives",
  async () => {
    const connection = open(localSocket(rig.socket));
    const chat = newChat();

    await connection.call("chats.create", { id: chat, title: "survives" });
    const list = watchChats(connection);
    const watched = watchChat(connection, chat);
    const leaveList = list.subscribe(() => undefined);
    const leaveChat = watched.subscribe(() => undefined);
    const before = await until(watched, (state) => state.view !== null);

    await until(list, (held) => held.value.rows.some((row) => row.id === chat));

    const restarting = rig.restart();

    await until(connection.state, (state) => state.kind === "away");
    const id = connection.outbox.send({ chat, text: "written while the server was down" });

    await restarting;
    connection.wake();

    const after = await until(watched, (state) => shows(state, id) && state.unsent.length === 0);

    expect(after.view?.generation).toBeGreaterThan(before.view?.generation ?? 0);
    expect(list.get().value.rows.some((row) => row.id === chat)).toBe(true);
    leaveList();
    leaveChat();
    connection.close();
  },
  SERVER_START_MS,
);

test("a chat watched again counts its new view as newer than the one it held", async () => {
  const connection = open(localSocket(rig.socket));
  const chat = newChat();

  await connection.call("chats.create", { id: chat, title: "again" });
  const watched = watchChat(connection, chat);
  const first = await until(watched, (state) => state.view !== null);
  const reopened = await until(
    watched,
    (state) => (state.view?.generation ?? 0) > (first.view?.generation ?? 0),
  );

  expect(reopened.view?.info.title).toBe("again");
  connection.close();
});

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

  expect(online.outbox.get().map((one) => one.id)).toEqual([id]);
  const watched = watchChat(online, chat);

  await until(watched, (state) => shows(state, id));
  await until(online.outbox, (list) => list.length === 0);
  expect(fileOutbox(path).load()).toEqual([]);
  online.close();
});

test("a connection to another server than the one paired with is refused", async () => {
  const connection = open(localSocket(rig.socket), { server: "server_someone-else" });
  const refused = until(connection.state, (state) => state.kind === "refused");

  await expect(connection.call("server.version", {})).rejects.toSatisfy(
    (cause) => cause instanceof ServerError && cause.code === "unavailable",
  );
  await refused;
  connection.close();
});

test("a stream refused by the server reports its error and stays stopped", async () => {
  const connection = open(localSocket(rig.socket));

  await opened(connection);
  const watched = watchChat(connection, newChat());
  const failed = await until(watched, (state) => state.error !== null);

  expect(failed.error?.code).toBe("not_found");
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
}

function holdingServer(): FakeServer {
  const asked: string[] = [];
  const bothAsked = Promise.withResolvers<void>();
  let sockets = 0;
  let dropCurrent = (): void => undefined;

  return {
    asked,
    bothAsked: bothAsked.promise,
    drop: () => dropCurrent(),
    dial() {
      const answersHeldCalls = sockets > 0;
      sockets += 1;
      const listeners: Listeners = { open: [], close: [], message: [] };
      let readyState = 0;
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
          if (readyState === 3) return;
          readyState = 3;

          for (const listener of listeners.close) listener({ data: null });
        },
        addEventListener(type: keyof Listeners, listener: Listener) {
          listeners[type].push(listener);
        },
      };

      dropCurrent = () => socket.close();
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
